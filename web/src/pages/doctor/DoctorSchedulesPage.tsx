import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import { providerApi } from '@/api/endpoints/provider';
import type {
  CreateDoctorScheduleRequest,
  DoctorLeaveStatus,
  DoctorSchedule,
  DoctorScheduleStatus,
  PatchDoctorScheduleRequest,
} from '@/api/types';
import {
  Alert,
  Button,
  ConfirmModal,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
  WeekScheduleGrid,
  type BadgeTone,
  type WeekScheduleBlock,
  type WeekScheduleGridRow,
  type WeekScheduleLeaveChip,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import {
  addDaysIso,
  formatClockIct,
  formatDateVi,
  formatWeekRangeVi,
  ictDateOf,
  ictDateTimeUtc,
  ictDayEndUtc,
  ictDayStartUtc,
  ictToday,
  startOfWeekIso,
  weekDates,
} from '@/lib/clinicTime';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';
import './DoctorSchedulesPage.css';

const SCHEDULE_STATUS_META: Record<DoctorScheduleStatus, { label: string; tone: BadgeTone }> = {
  DRAFT: { label: 'Nháp', tone: 'neutral' },
  PUBLISHED: { label: 'Đã phát hành', tone: 'success' },
  CANCELLED: { label: 'Đã huỷ', tone: 'danger' },
};

const LEAVE_STATUS_META: Record<DoctorLeaveStatus, { label: string; tone: BadgeTone }> = {
  PENDING: { label: 'Chờ duyệt', tone: 'warning' },
  APPROVED: { label: 'Đã duyệt', tone: 'success' },
  REJECTED: { label: 'Từ chối', tone: 'danger' },
  CANCELLED: { label: 'Đã huỷ', tone: 'neutral' },
};

const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function mapScheduleError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.code === 'STALE_RESOURCE_VERSION' || err.code === 'RESOURCE_VERSION_REQUIRED') {
      return 'Lịch đã thay đổi hoặc thiếu phiên bản. Hãy chọn lại lịch từ danh sách mới trước khi sửa.';
    }
    if (err.status === 409) {
      return 'Lịch bị trùng giờ với ca khác của bác sĩ hoặc xung đột nghỉ phép.';
    }
    if (err.status === 403) {
      return 'Bạn không có quyền với bác sĩ/cơ sở này.';
    }
    if (err.status === 422) {
      return err.message || 'Dữ liệu chưa hợp lệ.';
    }
    if (err.status === 429) {
      return 'Quá nhiều yêu cầu, vui lòng thử lại sau ít giây.';
    }
    if (err.status >= 500) {
      return 'Hệ thống tạm thời không khả dụng.';
    }
    return err.message || fallback;
  }
  return fallback;
}

export function DoctorSchedulesPage() {
  usePageMeta(
    'Lịch làm việc & nghỉ phép',
    'Quản lý ca làm việc tuần, phát hành/huỷ lịch và đơn nghỉ phép của bác sĩ.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const assignedBranchId = user?.branchId ?? null;
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const branchId = isAdmin && selectedBranchId ? selectedBranchId : assignedBranchId;
  const canManageAll = user?.permissions.includes('doctor.schedule.manage.all') ?? false;
  const canManageSelf =
    (user?.permissions.includes('doctor.schedule.manage.self') ?? false) && Boolean(user?.doctorId);
  const canCreateLeave =
    (user?.permissions.includes('doctor.leave.create.self') ?? false) && Boolean(user?.doctorId);
  const canReviewLeave = user?.permissions.includes('doctor.leave.review') ?? false;

  const canManageSchedule = (doctorId?: string | null) =>
    canManageAll || (canManageSelf && Boolean(doctorId) && doctorId === user?.doctorId);

  const [weekStart, setWeekStart] = useState(() => startOfWeekIso(ictToday()));
  const [filterFrom, setFilterFrom] = useState(() => startOfWeekIso(ictToday()));
  const [filterTo, setFilterTo] = useState(() => addDaysIso(startOfWeekIso(ictToday()), 6));
  const [filterError, setFilterError] = useState<string | null>(null);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(user?.doctorId ?? '');
  const [editingSchedule, setEditingSchedule] = useState<DoctorSchedule | null>(null);

  // Schedule form state
  const [shiftId, setShiftId] = useState('');
  const [applyDate, setApplyDate] = useState(() => ictToday());
  const [roomId, setRoomId] = useState('');
  const [specialtyId, setSpecialtyId] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('12:00');
  const [changeReason, setChangeReason] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateUuid());
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Cancel modal state
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Leave form state
  const [leaveFromDate, setLeaveFromDate] = useState(() => ictToday());
  const [leaveToDate, setLeaveToDate] = useState(() => ictToday());
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveIdempKey, setLeaveIdempKey] = useState(() => generateUuid());
  const [leaveFeedback, setLeaveFeedback] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);

  // Popup state: schedule form (create/edit) and create-leave form
  const [scheduleFormOpen, setScheduleFormOpen] = useState(false);
  const [leaveFormOpen, setLeaveFormOpen] = useState(false);

  const doctorsQuery = useQuery({
    queryKey: ['provider-schedules', 'doctors', branchId],
    queryFn: () => catalogApi.listDoctors({ branchId: branchId ?? undefined, pageSize: 100 }),
    enabled: Boolean(branchId),
  });

  const branchesQuery = useQuery({
    queryKey: ['provider-schedules', 'branches'],
    queryFn: () => catalogApi.listBranches({ pageSize: 100 }),
    enabled: Boolean(assignedBranchId),
  });

  const branchOptions = useMemo(() => {
    const items = (branchesQuery.data?.items ?? []).filter((b) => b.status === 'ACTIVE');
    const scoped = isAdmin ? items : items.filter((b) => b.id === assignedBranchId);
    const options = scoped.map((b) => ({ value: b.id, label: b.name }));
    if (branchId && !options.some((o) => o.value === branchId)) {
      options.unshift({ value: branchId, label: branchId });
    }
    return options;
  }, [branchesQuery.data?.items, branchId, isAdmin, assignedBranchId]);

  const scopeDoctors = useMemo(() => {
    const all = (doctorsQuery.data?.items ?? []).filter((d) => d.status === 'ACTIVE');
    if (isAdmin) return all;
    if (user?.doctorId) return all.filter((d) => d.id === user.doctorId);
    return all;
  }, [doctorsQuery.data?.items, isAdmin, user?.doctorId]);

  const effectiveDoctorId = useMemo(() => {
    if (!isAdmin && user?.doctorId) return user.doctorId;
    if (selectedDoctorId) return selectedDoctorId;
    return scopeDoctors[0]?.id ?? '';
  }, [isAdmin, scopeDoctors, selectedDoctorId, user?.doctorId]);

  const schedulesQuery = useQuery({
    queryKey: [
      'provider-schedules',
      'list',
      branchId,
      weekStart,
      isAdmin ? selectedDoctorId || 'all' : effectiveDoctorId,
    ],
    queryFn: () =>
      providerApi.listSchedules({
        branchId: branchId ?? undefined,
        doctorId: isAdmin ? selectedDoctorId || undefined : effectiveDoctorId || undefined,
        from: ictDayStartUtc(weekStart),
        to: ictDayEndUtc(addDaysIso(weekStart, 6)),
        size: 100,
      }),
    enabled: Boolean(branchId),
  });

  const leavesQuery = useQuery({
    queryKey: [
      'provider-schedules',
      'leaves',
      branchId,
      weekStart,
      isAdmin ? selectedDoctorId || 'all' : effectiveDoctorId,
    ],
    queryFn: () =>
      providerApi.listLeaves({
        doctorId: isAdmin ? selectedDoctorId || undefined : effectiveDoctorId || undefined,
        from: ictDayStartUtc(weekStart),
        to: ictDayEndUtc(addDaysIso(weekStart, 6)),
        size: 100,
      }),
    enabled: Boolean(branchId),
  });

  const shiftsQuery = useQuery({
    queryKey: ['provider-schedules', 'shifts', branchId],
    queryFn: () => providerApi.listWorkShifts({ branchId: branchId ?? undefined }),
    enabled: Boolean(branchId),
  });

  const roomsQuery = useQuery({
    queryKey: ['provider-schedules', 'rooms', branchId],
    queryFn: () => catalogApi.listRooms({ branchId: branchId ?? undefined }),
    enabled: Boolean(branchId),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['provider-schedules', 'doctor-specialties', effectiveDoctorId],
    queryFn: () => catalogApi.listDoctorSpecialties(effectiveDoctorId),
    enabled: Boolean(branchId && effectiveDoctorId),
  });

  const catalogSpecialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties'],
    queryFn: () => catalogApi.listSpecialties({ pageSize: 100 }),
    enabled: Boolean(branchId),
  });

  const shifts = useMemo(() => shiftsQuery.data?.items ?? [], [shiftsQuery.data?.items]);
  const activeShifts = useMemo(() => shifts.filter((s) => s.status === 'ACTIVE'), [shifts]);
  const rooms = useMemo(() => roomsQuery.data?.items ?? [], [roomsQuery.data?.items]);
  const doctorSpecialties = useMemo(
    () => specialtiesQuery.data?.items ?? [],
    [specialtiesQuery.data?.items],
  );
  const specialtyMap = useMemo(
    () => new Map((catalogSpecialtiesQuery.data?.items ?? []).map((s) => [s.id, s.name])),
    [catalogSpecialtiesQuery.data?.items],
  );
  const roomMap = useMemo(
    () => new Map(rooms.map((r) => [r.roomId, r.roomName])),
    [rooms],
  );

  // Set sensible defaults when lists load (create mode only)
  useEffect(() => {
    if (!editingSchedule && shifts.length > 0 && !shiftId) {
      setShiftId(shifts[0]!.shiftId);
      setStartTime((shifts[0]!.startsAtTime ?? '08:00').slice(0, 5));
      setEndTime((shifts[0]!.endsAtTime ?? '12:00').slice(0, 5));
    }
  }, [editingSchedule, shiftId, shifts]);

  // Đồng bộ ô Từ/Đến ngày theo tuần đang xem khi chuyển tuần bằng nút điều hướng.
  useEffect(() => {
    setFilterFrom(weekStart);
    setFilterTo(addDaysIso(weekStart, 6));
    setFilterError(null);
  }, [weekStart]);

  useEffect(() => {
    if (!editingSchedule && rooms.length > 0 && !roomId) {
      setRoomId(rooms[0]!.roomId);
    }
  }, [editingSchedule, roomId, rooms]);

  useEffect(() => {
    if (!editingSchedule && doctorSpecialties.length > 0 && !specialtyId) {
      setSpecialtyId(doctorSpecialties[0]!.specialtyId);
    }
  }, [doctorSpecialties, editingSchedule, specialtyId]);

  // Query affected appointments when cancel modal is opened
  const affectedAppointmentsQuery = useQuery({
    queryKey: [
      'provider-schedules',
      'affected-appointments',
      editingSchedule?.scheduleId,
      branchId,
    ],
    queryFn: () => {
      const day = ictDateOf(editingSchedule!.startsAt);
      return appointmentsApi.listAppointments({
        branchId: branchId ?? undefined,
        from: ictDayStartUtc(day),
        to: ictDayEndUtc(day),
        pageSize: 100,
      });
    },
    enabled: Boolean(cancelOpen && editingSchedule && branchId),
  });

  const affectedAppointmentsCount = useMemo(() => {
    const items = affectedAppointmentsQuery.data?.items ?? [];
    return items.filter(
      (a) =>
        a.doctorId === editingSchedule?.doctorId &&
        a.status !== 'CANCELLED' &&
        a.status !== 'NO_SHOW' &&
        a.status !== 'EXPIRED',
    ).length;
  }, [affectedAppointmentsQuery.data?.items, editingSchedule?.doctorId]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['provider-schedules', 'list'] });
    void queryClient.invalidateQueries({ queryKey: ['provider-schedules', 'leaves'] });
  };

  const createScheduleMutation = useMutation({
    mutationFn: ({ body, key }: { body: CreateDoctorScheduleRequest; key: string }) =>
      providerApi.createSchedule(body, key),
    onSuccess: () => {
      setFormError(null);
      setIdempotencyKey(generateUuid());
      invalidateAll();
    },
    onError: (err) => {
      setFormError(mapScheduleError(err, 'Không thể tạo lịch làm việc.'));
    },
  });

  const updateScheduleMutation = useMutation({
    mutationFn: ({ id, body, version }: { id: string; body: PatchDoctorScheduleRequest; version: number | undefined }) =>
      providerApi.updateSchedule(id, body, version),
    onSuccess: (res) => {
      setFormError(null);
      setFormSuccess('Đã cập nhật lịch làm việc.');
      setEditingSchedule(res.data);
      setScheduleFormOpen(false);
      invalidateAll();
    },
    onError: (err) => {
      setFormError(mapScheduleError(err, 'Không thể cập nhật lịch làm việc.'));
      invalidateAll();
    },
  });

  const publishScheduleMutation = useMutation({
    mutationFn: (schedule: DoctorSchedule) => providerApi.publishSchedule(schedule.scheduleId, schedule.scheduleVersion),
    onSuccess: (res) => {
      setFormError(null);
      setFormSuccess('Đã phát hành lịch làm việc.');
      if (editingSchedule?.scheduleId === res.data.scheduleId) {
        setEditingSchedule(res.data);
      }
      setScheduleFormOpen(false);
      invalidateAll();
    },
    onError: (err) => {
      setFormError(mapScheduleError(err, 'Không thể phát hành lịch làm việc.'));
      invalidateAll();
    },
  });

  const cancelScheduleMutation = useMutation({
    mutationFn: ({ schedule, reason }: { schedule: DoctorSchedule; reason: string }) =>
      providerApi.cancelSchedule(schedule.scheduleId, reason, schedule.scheduleVersion),
    onSuccess: () => {
      setCancelOpen(false);
      setCancelReason('');
      setChangeReason('');
      setCancelError(null);
      setEditingSchedule(null);
      setScheduleFormOpen(false);
      setFormError(null);
      setFormSuccess('Đã huỷ lịch làm việc.');
      invalidateAll();
    },
    onError: (err) => {
      setCancelError(mapScheduleError(err, 'Không thể huỷ lịch làm việc.'));
      invalidateAll();
    },
  });

  const createLeaveMutation = useMutation({
    mutationFn: () =>
      providerApi.createLeave(
        {
          doctorId: effectiveDoctorId,
          startsAt: ictDayStartUtc(leaveFromDate),
          endsAt: ictDayEndUtc(leaveToDate),
          reason: leaveReason.trim(),
        },
        leaveIdempKey,
      ),
    onSuccess: () => {
      setLeaveReason('');
      setLeaveIdempKey(generateUuid());
      setLeaveFeedback({ tone: 'success', text: 'Đã gửi đơn nghỉ phép (Chờ duyệt).' });
      setLeaveFormOpen(false);
      invalidateAll();
    },
    onError: (err) => {
      setLeaveFeedback({
        tone: 'danger',
        text: mapScheduleError(err, 'Không thể gửi đơn nghỉ phép.'),
      });
    },
  });

  const decideLeaveMutation = useMutation({
    mutationFn: ({ leaveId, decision }: { leaveId: string; decision: 'APPROVED' | 'REJECTED' }) =>
      providerApi.decideLeave(leaveId, { decision }),
    onSuccess: (_res, vars) => {
      setLeaveFeedback({
        tone: 'success',
        text: vars.decision === 'APPROVED' ? 'Đã duyệt đơn nghỉ phép.' : 'Đã từ chối đơn nghỉ phép.',
      });
      invalidateAll();
    },
    onError: (err) => {
      setLeaveFeedback({
        tone: 'danger',
        text: mapScheduleError(err, 'Không thể xử lý đơn nghỉ phép.'),
      });
    },
  });

  const openEditSchedule = (schedule: DoctorSchedule) => {
    setEditingSchedule(schedule);
    setShiftId(
      schedule.shiftId && activeShifts.some((s) => s.shiftId === schedule.shiftId)
        ? schedule.shiftId
        : (activeShifts[0]?.shiftId ?? ''),
    );
    setApplyDate(ictDateOf(schedule.startsAt));
    setStartTime(formatClockIct(schedule.startsAt));
    setEndTime(formatClockIct(schedule.endsAt));
    setRoomId(schedule.roomId ?? '');
    setSpecialtyId(schedule.specialtyId ?? '');
    setChangeReason('');
    setFormError(null);
    setFormSuccess(null);
    setScheduleFormOpen(true);
  };

  const resetToCreateMode = () => {
    setEditingSchedule(null);
    setShiftId(activeShifts[0]?.shiftId ?? '');
    setApplyDate(ictToday());
    setStartTime((activeShifts[0]?.startsAtTime ?? '08:00').slice(0, 5));
    setEndTime((activeShifts[0]?.endsAtTime ?? '12:00').slice(0, 5));
    setRoomId(rooms[0]?.roomId ?? '');
    setSpecialtyId(doctorSpecialties[0]?.specialtyId ?? '');
    setChangeReason('');
    setIdempotencyKey(generateUuid());
    setFormError(null);
    setFormSuccess(null);
  };

  const handleShiftChange = (nextShiftId: string) => {
    setShiftId(nextShiftId);
    const nextShift = activeShifts.find((s) => s.shiftId === nextShiftId);
    if (nextShift) {
      setStartTime(nextShift.startsAtTime.slice(0, 5));
      setEndTime(nextShift.endsAtTime.slice(0, 5));
    }
  };

  const startCreateForDay = (doctorId: string, day: string) => {
    setEditingSchedule(null);
    if (isAdmin) setSelectedDoctorId(doctorId);
    setShiftId(activeShifts[0]?.shiftId ?? '');
    setStartTime((activeShifts[0]?.startsAtTime ?? '08:00').slice(0, 5));
    setEndTime((activeShifts[0]?.endsAtTime ?? '12:00').slice(0, 5));
    setApplyDate(day);
    setRoomId(rooms[0]?.roomId ?? '');
    setSpecialtyId('');
    setChangeReason('');
    setIdempotencyKey(generateUuid());
    setFormError(null);
    setFormSuccess(null);
    setScheduleFormOpen(true);
  };

  const openCancelSchedule = () => {
    setCancelReason(changeReason);
    setCancelError(
      changeReason.trim().length < 3 ? 'Lý do huỷ là bắt buộc' : null,
    );
    setCancelOpen(true);
  };

  const validateTimes = (): boolean => {
    if (!startTime || !endTime) {
      setFormError('Vui lòng nhập giờ bắt đầu và giờ kết thúc.');
      return false;
    }
    if (endTime !== '00:00' && endTime <= startTime) {
      setFormError('Giờ kết thúc phải sau giờ bắt đầu.');
      return false;
    }
    return true;
  };

  const handleApplyFilter = () => {
    if (!filterFrom || !filterTo) {
      setFilterError('Vui lòng chọn đầy đủ Từ ngày và Đến ngày.');
      return;
    }
    if (filterTo < filterFrom) {
      setFilterError('Đến ngày phải từ ngày chọn trở đi. Vui lòng chọn lại khoảng ngày.');
      return;
    }
    setFilterError(null);
    setWeekStart(startOfWeekIso(filterFrom));
  };

  const buildCreatePayload = (status: 'DRAFT' | 'PUBLISHED'): CreateDoctorScheduleRequest => {
    const chosenShift = activeShifts.find((s) => s.shiftId === shiftId) ?? activeShifts[0];
    const startClock = (startTime || chosenShift?.startsAtTime || '08:00').slice(0, 5);
    const endClock = (endTime || chosenShift?.endsAtTime || '12:00').slice(0, 5);
    const endDay = endClock === '00:00' ? addDaysIso(applyDate, 1) : applyDate;
    return {
      doctorId: effectiveDoctorId,
      branchId: branchId!,
      specialtyId: specialtyId || doctorSpecialties[0]?.specialtyId || '',
      roomId: roomId || undefined,
      shiftId: chosenShift?.shiftId || undefined,
      startsAt: ictDateTimeUtc(applyDate, startClock),
      endsAt: ictDateTimeUtc(endDay, endClock),
      status,
    };
  };

  const handleSaveDraft = async () => {
    if (!canManageSchedule(effectiveDoctorId) || !branchId) return;
    if (!validateTimes()) return;
    setFormError(null);
    setFormSuccess(null);
    try {
      await createScheduleMutation.mutateAsync({
        body: buildCreatePayload('DRAFT'),
        key: idempotencyKey,
      });
      setFormSuccess('Đã lưu nháp lịch làm việc.');
      setScheduleFormOpen(false);
    } catch {
      // handled in onError
    }
  };

  const handleSaveAndPublish = async () => {
    if (!canManageSchedule(effectiveDoctorId) || !branchId) return;
    if (!validateTimes()) return;
    setFormError(null);
    setFormSuccess(null);
    try {
      const created = await createScheduleMutation.mutateAsync({
        body: buildCreatePayload('DRAFT'),
        key: idempotencyKey,
      });
      await publishScheduleMutation.mutateAsync(created.data);
    } catch {
      // handled in onError
    }
  };

  const handleSaveEdit = async () => {
    if (!editingSchedule || !canManageSchedule(editingSchedule.doctorId)) return;
    if (!validateTimes()) return;
    setFormError(null);
    setFormSuccess(null);

    const patch: PatchDoctorScheduleRequest = {};
    if (roomId && roomId !== (editingSchedule.roomId ?? '')) {
      patch.roomId = roomId;
    }
    if (specialtyId && specialtyId !== (editingSchedule.specialtyId ?? '')) {
      patch.specialtyId = specialtyId;
    }
    const shiftChanged = Boolean(shiftId && shiftId !== (editingSchedule.shiftId ?? ''));
    const dateChanged = applyDate !== ictDateOf(editingSchedule.startsAt);
    const startChanged = startTime !== formatClockIct(editingSchedule.startsAt);
    const endChanged = endTime !== formatClockIct(editingSchedule.endsAt);
    if (shiftChanged) {
      patch.shiftId = shiftId;
    }
    if (shiftChanged || dateChanged || startChanged || endChanged) {
      const endDay = endTime === '00:00' ? addDaysIso(applyDate, 1) : applyDate;
      patch.startsAt = ictDateTimeUtc(applyDate, startTime);
      patch.endsAt = ictDateTimeUtc(endDay, endTime);
    }

    if (Object.keys(patch).length === 0) {
      setFormError('Chưa có thay đổi nào để lưu.');
      return;
    }

    updateScheduleMutation.mutate({
      id: editingSchedule.scheduleId,
      body: patch,
      version: editingSchedule.scheduleVersion,
    });
  };

  const handleConfirmCancel = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!editingSchedule) return;
    if (cancelReason.trim().length < 3) {
      setCancelError('Lý do huỷ là bắt buộc và cần ít nhất 3 ký tự');
      return;
    }
    setCancelError(null);
    cancelScheduleMutation.mutate({
      schedule: editingSchedule,
      reason: cancelReason.trim(),
    });
  };

  const handleLeaveSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!leaveReason.trim()) {
      setLeaveFeedback({ tone: 'danger', text: 'Vui lòng nhập lý do nghỉ phép.' });
      return;
    }
    setLeaveFeedback(null);
    createLeaveMutation.mutate();
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];
  const days = useMemo(() => weekDates(weekStart), [weekStart]);
  const schedules = useMemo(
    () => schedulesQuery.data?.items ?? [],
    [schedulesQuery.data?.items],
  );
  const leaves = useMemo(() => leavesQuery.data?.items ?? [], [leavesQuery.data?.items]);

  const displayedDoctors = useMemo(() => {
    if (isAdmin && selectedDoctorId) {
      return scopeDoctors.filter((d) => d.id === selectedDoctorId);
    }
    if (scopeDoctors.length > 0) return scopeDoctors;
    if (user?.doctorId) {
      return [
        {
          id: user.doctorId,
          fullName: user.fullName,
          title: 'Bác sĩ',
          status: 'ACTIVE' as const,
          operationalStatus: 'AVAILABLE' as const,
          branchIds: branchId ? [branchId] : [],
          specialtyIds: [],
        },
      ];
    }
    return [];
  }, [branchId, isAdmin, scopeDoctors, selectedDoctorId, user?.doctorId, user?.fullName]);

  const gridColumns = useMemo(
    () =>
      days.map((day, index) => ({
        date: day,
        label: WEEKDAY_LABELS[index] ?? day,
        subLabel: formatDateVi(day),
      })),
    [days],
  );

  const gridRows = useMemo<WeekScheduleGridRow[]>(
    () =>
      displayedDoctors.map((doc) => {
        const blocksByDate: Record<string, WeekScheduleBlock[]> = {};
        const leavesByDate: Record<string, WeekScheduleLeaveChip[]> = {};
        for (const day of days) {
          const dayBlocks = schedules.filter(
            (s) => s.doctorId === doc.id && ictDateOf(s.startsAt) === day,
          );
          if (dayBlocks.length > 0) {
            blocksByDate[day] = dayBlocks.map((sch) => ({
              id: sch.scheduleId,
              timeLabel: `${formatClockIct(sch.startsAt)}–${formatClockIct(sch.endsAt)}`,
              statusLabel: SCHEDULE_STATUS_META[sch.status].label,
              statusTone: SCHEDULE_STATUS_META[sch.status].tone,
              roomLabel: sch.roomId
                ? `Phòng khám: ${roomMap.get(sch.roomId) ?? sch.roomId}`
                : undefined,
              specialtyLabel: sch.specialtyId
                ? `Chuyên khoa: ${specialtyMap.get(sch.specialtyId) ?? sch.specialtyId}`
                : undefined,
              cancelled: sch.status === 'CANCELLED',
            }));
          }
          const dayLeaves = leaves.filter((l) => {
            if (l.doctorId !== doc.id) return false;
            const startDay = ictDateOf(l.startsAt);
            const endDay = ictDateOf(l.endsAt);
            return day >= startDay && day <= endDay;
          });
          if (dayLeaves.length > 0) {
            leavesByDate[day] = dayLeaves.map((l) => ({
              id: l.leaveId,
              statusLabel: LEAVE_STATUS_META[l.status].label,
              statusTone: LEAVE_STATUS_META[l.status].tone,
            }));
          }
        }
        return { id: doc.id, title: doc.fullName, blocksByDate, leavesByDate };
      }),
    [days, displayedDoctors, schedules, leaves, roomMap, specialtyMap],
  );

  if (!branchId) {
    return (
      <StaffShell
        roleLabel={user ? getStaffRoleLabel(user) : 'Nhân viên'}
        pageTitle="Lịch làm việc & nghỉ phép"
        navItems={navItems}
        user={user}
        onLogout={handleLogout}
      >
        <ErrorState
          title="Tài khoản chưa được gán cơ sở"
          description="Vui lòng liên hệ quản trị viên để gán cơ sở làm việc."
          onRetry={handleLogout}
        />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Nhân viên'}
      pageTitle="Lịch làm việc & nghỉ phép"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={
        <div className="patient-header-actions">
          <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
        </div>
      }
    >
      <PageHeader
        title="Lịch làm việc & nghỉ phép của bác sĩ"
        subtitle="Xem lịch tuần, tạo/phát hành ca làm việc và quản lý đơn nghỉ phép"
        breadcrumbs={[{ label: 'Lịch làm việc & nghỉ phép' }]}
      />

      {/* Thanh lọc: cơ sở, khoảng ngày, điều hướng tuần (chọn bác sĩ khi là Admin) */}
      <section className="patient-panel" aria-label="Thanh lọc lịch làm việc">
        <div className="doctor-schedules-filter__row">
          <FormField id="schedule-filter-branch" label="Cơ sở">
            <Select
              id="schedule-filter-branch"
              value={branchId ?? ''}
              onChange={(e) => {
                setSelectedBranchId(e.target.value);
                if (isAdmin) setSelectedDoctorId('');
              }}
              options={branchOptions}
            />
          </FormField>

          <FormField id="schedule-filter-from" label="Từ ngày">
            <Input
              id="schedule-filter-from"
              type="date"
              value={filterFrom}
              onChange={(e) => {
                setFilterFrom(e.target.value);
                setFilterError(null);
              }}
            />
          </FormField>

          <FormField id="schedule-filter-to" label="Đến ngày">
            <Input
              id="schedule-filter-to"
              type="date"
              value={filterTo}
              onChange={(e) => {
                setFilterTo(e.target.value);
                setFilterError(null);
              }}
            />
          </FormField>

          {isAdmin && (
            <div className="doctor-schedules-doctor-filter">
              <FormField id="schedule-filter-doctor" label="Bác sĩ">
                <Select
                  id="schedule-filter-doctor"
                  value={selectedDoctorId}
                  onChange={(e) => setSelectedDoctorId(e.target.value)}
                  options={[
                    { value: '', label: 'Tất cả bác sĩ trong cơ sở' },
                    ...scopeDoctors.map((d) => ({ value: d.id, label: d.fullName })),
                  ]}
                />
              </FormField>
            </div>
          )}

          <div className="doctor-schedules-filter__actions">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setWeekStart((prev) => addDaysIso(prev, -7))}
            >
              Tuần trước
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setWeekStart(startOfWeekIso(ictToday()))}
            >
              Tuần này
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setWeekStart((prev) => addDaysIso(prev, 7))}
            >
              Tuần sau
            </Button>
            <Button type="button" size="sm" onClick={handleApplyFilter}>
              Áp dụng
            </Button>
          </div>
        </div>

        <div className="doctor-schedules-filter__week">
          <strong data-testid="week-label">{formatWeekRangeVi(weekStart)}</strong>
        </div>

        {filterError && (
          <div className="auth-card__alert">
            <Alert tone="danger">{filterError}</Alert>
          </div>
        )}

        {schedulesQuery.data && schedulesQuery.data.total > schedulesQuery.data.items.length && (
          <Alert tone="warning">
            <span data-testid="schedule-truncated-note">
              Hiển thị {schedulesQuery.data.items.length}/{schedulesQuery.data.total} lịch trong tuần.
            </span>
          </Alert>
        )}
      </section>

      {/* Lưới lịch tuần (trái) + panel phải: biểu mẫu ca và nghỉ phép */}
      <div className="doctor-schedules-layout">
        <section className="patient-panel" aria-label="Lưới lịch tuần">
          <div className="doctor-schedules-toolbar">
            {canManageSchedule(effectiveDoctorId) && (
              <Button
                type="button"
                variant="primary"
                onClick={() => {
                  resetToCreateMode();
                  setScheduleFormOpen(true);
                }}
              >
                + Thêm ca làm việc
              </Button>
            )}
            {canCreateLeave && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setLeaveFeedback(null);
                  setLeaveFormOpen(true);
                }}
              >
                + Tạo đơn nghỉ phép
              </Button>
            )}
          </div>

          {formSuccess && !scheduleFormOpen && (
            <div className="auth-card__alert">
              <Alert tone="success">{formSuccess}</Alert>
            </div>
          )}

          {schedulesQuery.isLoading && <Skeleton height="200px" />}

          {schedulesQuery.isError && (
            <ErrorState
              title="Không thể tải lịch làm việc"
              onRetry={() => void schedulesQuery.refetch()}
            />
          )}

          {schedulesQuery.isSuccess && displayedDoctors.length === 0 && (
            <EmptyState
              title="Tuần này chưa có lịch"
              description="Chưa có bác sĩ nào trong cơ sở này để hiển thị lịch tuần."
            />
          )}

          {schedulesQuery.isSuccess && displayedDoctors.length > 0 && (
            <>
              {schedules.length === 0 && (
                <p className="doctor-schedules-empty-note">
                  <strong>Tuần này chưa có lịch</strong>{' '}
                  <span>Bấm “+ Thêm ca” ở ngày muốn tạo để đăng ký ca làm việc đầu tiên.</span>
                </p>
              )}
              <WeekScheduleGrid
                ariaLabel="Lưới lịch tuần"
                firstColumnLabel="Bác sĩ"
                columns={gridColumns}
                rows={gridRows}
                addLabel="+ Thêm ca"
                canAdd={(row) => canManageSchedule(row.id)}
                onAdd={(rowId, date) => startCreateForDay(rowId, date)}
                onSelectBlock={(blockId) => {
                  const schedule = schedules.find((s) => s.scheduleId === blockId);
                  if (schedule) openEditSchedule(schedule);
                }}
                rowTestId={(row) => `schedule-row-${row.id}`}
                cellTestId={(row, date) => `schedule-cell-${row.id}-${date}`}
                blockTestId={(block) => `schedule-block-${block.id}`}
                addTestId={(row, date) => `schedule-add-${row.id}-${date}`}
              />
            </>
          )}
        </section>

      <aside className="doctor-schedules-side">
        {/* Form tạo / sửa ca làm việc */}
        {canManageSchedule(editingSchedule?.doctorId ?? effectiveDoctorId) && (
          <Modal
            open={scheduleFormOpen}
            onClose={() => setScheduleFormOpen(false)}
            title={editingSchedule ? 'Biểu mẫu ca / lịch' : 'Thêm ca làm việc'}
            className="ui-modal--wide"
          >
          <div data-testid="schedule-form" aria-label="Biểu mẫu ca / lịch">
            {editingSchedule && (
              <div className="reception-section-head">
                <Button type="button" size="sm" variant="ghost" onClick={resetToCreateMode}>
                  + Tạo ca mới
                </Button>
              </div>
            )}

            {editingSchedule && (
              <p className="patient-panel__meta">
                Đang chỉnh sửa ca ngày {formatDateVi(applyDate)} ·{' '}
                {SCHEDULE_STATUS_META[editingSchedule.status].label}
              </p>
            )}

            {editingSchedule?.status === 'PUBLISHED' && (
              <div className="auth-card__alert">
                <Alert tone="info">
                  Lịch đã phát hành: mọi thay đổi sẽ phát sự kiện{' '}
                  <strong>DoctorScheduleChanged</strong> để Scheduling đồng bộ slot khám.
                </Alert>
              </div>
            )}

            {formError && (
              <div className="auth-card__alert" data-testid="schedule-form-error">
                <Alert tone="danger">{formError}</Alert>
              </div>
            )}

            {formSuccess && (
              <div className="auth-card__alert">
                <Alert tone="success">{formSuccess}</Alert>
              </div>
            )}

            <div className="reception-walkin-form">
              <FormField id="schedule-shift" label="Ca làm việc">
                <Select
                  id="schedule-shift"
                  value={shiftId}
                  onChange={(e) => handleShiftChange(e.target.value)}
                  options={activeShifts.map((s) => ({
                    value: s.shiftId,
                    label: `${s.shiftName} ${s.startsAtTime.slice(0, 5)}–${s.endsAtTime.slice(0, 5)}`,
                  }))}
                />
              </FormField>

              <FormField id="schedule-date" label="Ngày áp dụng">
                <Input
                  id="schedule-date"
                  type="date"
                  value={applyDate}
                  onChange={(e) => setApplyDate(e.target.value)}
                />
              </FormField>

              <div className="doctor-schedules-times">
                <FormField id="schedule-start-time" label="Bắt đầu">
                  <Input
                    id="schedule-start-time"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                  />
                </FormField>
                <FormField id="schedule-end-time" label="Kết thúc">
                  <Input
                    id="schedule-end-time"
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                  />
                </FormField>
              </div>

              <FormField id="schedule-room" label="Phòng khám">
                <Select
                  id="schedule-room"
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  options={rooms.map((r) => ({ value: r.roomId, label: r.roomName }))}
                />
              </FormField>

              <FormField id="schedule-specialty" label="Chuyên khoa">
                <Select
                  id="schedule-specialty"
                  value={specialtyId}
                  onChange={(e) => setSpecialtyId(e.target.value)}
                  options={doctorSpecialties.map((ds) => ({
                    value: ds.specialtyId,
                    label: specialtyMap.get(ds.specialtyId) ?? ds.specialtyId,
                  }))}
                />
              </FormField>

              <FormField
                id="schedule-change-reason"
                label="Lý do thay đổi/hủy"
                hint="Bắt buộc khi huỷ lịch (tối thiểu 3 ký tự) — sẽ được điền sẵn vào popup huỷ."
              >
                <Input
                  id="schedule-change-reason"
                  placeholder="Nhập lý do thay đổi hoặc huỷ ca làm việc..."
                  value={changeReason}
                  onChange={(e) => setChangeReason(e.target.value)}
                />
              </FormField>

              <div className="reception-verify-actions">
                {!editingSchedule ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={createScheduleMutation.isPending}
                      onClick={() => void handleSaveDraft()}
                    >
                      Lưu nháp
                    </Button>
                    <Button
                      type="button"
                      disabled={
                        createScheduleMutation.isPending || publishScheduleMutation.isPending
                      }
                      onClick={() => void handleSaveAndPublish()}
                    >
                      Publish
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      disabled={updateScheduleMutation.isPending}
                      onClick={() => void handleSaveEdit()}
                    >
                      Lưu thay đổi
                    </Button>
                    {editingSchedule.status === 'DRAFT' && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={publishScheduleMutation.isPending}
                        onClick={() => publishScheduleMutation.mutate(editingSchedule)}
                      >
                        Publish
                      </Button>
                    )}
                    <Button type="button" variant="danger" onClick={openCancelSchedule}>
                      Huỷ lịch
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
          </Modal>
        )}

        {/* Quản lý nghỉ phép */}
        <section className="patient-panel" aria-label="Nghỉ phép của bác sĩ">
          <h2 className="patient-panel__title">Nghỉ phép / xung đột</h2>

          {leaveFeedback && (
            <div className="auth-card__alert">
              <Alert tone={leaveFeedback.tone}>{leaveFeedback.text}</Alert>
            </div>
          )}

          {canCreateLeave && (
            <Modal
              open={leaveFormOpen}
              onClose={() => setLeaveFormOpen(false)}
              title="Tạo đơn nghỉ phép"
            >
              <div className="patient-stack">
                {leaveFeedback?.tone === 'danger' && (
                  <div className="auth-card__alert">
                    <Alert tone="danger">{leaveFeedback.text}</Alert>
                  </div>
                )}
            <form className="reception-walkin-form" onSubmit={handleLeaveSubmit}>
              <FormField id="leave-from" label="Từ ngày" required>
                <Input
                  id="leave-from"
                  type="date"
                  value={leaveFromDate}
                  onChange={(e) => setLeaveFromDate(e.target.value)}
                />
              </FormField>
              <FormField id="leave-to" label="Đến ngày" required>
                <Input
                  id="leave-to"
                  type="date"
                  value={leaveToDate}
                  onChange={(e) => setLeaveToDate(e.target.value)}
                />
              </FormField>
              <FormField id="leave-reason" label="Lý do nghỉ phép" required>
                <Input
                  id="leave-reason"
                  placeholder="Ví dụ: Hội thảo chuyên môn, việc gia đình..."
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                />
              </FormField>
              <div className="reception-verify-actions">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLeaveFormOpen(false)}
                >
                  Đóng
                </Button>
                <Button type="submit" loading={createLeaveMutation.isPending}>
                  Gửi đơn nghỉ phép
                </Button>
              </div>
            </form>
              </div>
            </Modal>
          )}

          <h3 className="doctor-schedules-leave-list-title">Đơn nghỉ phép hiện tại</h3>

          <div className="doctor-leaves-list">
            {leaves.length === 0 ? (
              <EmptyState title="Không có đơn nghỉ phép trong tuần" />
            ) : (
              leaves.map((leave) => {
                const meta = LEAVE_STATUS_META[leave.status];
                return (
                  <div key={leave.leaveId} className="reception-availability-card">
                    <div className="reception-availability-card__top">
                      <strong>
                        {formatDateVi(ictDateOf(leave.startsAt))} –{' '}
                        {formatDateVi(ictDateOf(leave.endsAt))}
                      </strong>
                      <StatusBadge label={meta.label} tone={meta.tone} />
                    </div>
                    <p className="public-card__meta">{leave.reason}</p>
                    {canReviewLeave && leave.status === 'PENDING' && (
                      <div className="reception-verify-actions">
                        <Button
                          type="button"
                          size="sm"
                          disabled={decideLeaveMutation.isPending}
                          onClick={() =>
                            decideLeaveMutation.mutate({
                              leaveId: leave.leaveId,
                              decision: 'APPROVED',
                            })
                          }
                        >
                          Duyệt
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={decideLeaveMutation.isPending}
                          onClick={() =>
                            decideLeaveMutation.mutate({
                              leaveId: leave.leaveId,
                              decision: 'REJECTED',
                            })
                          }
                        >
                          Từ chối
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </aside>
      </div>

      {/* Modal xác nhận huỷ ca làm việc */}
      <ConfirmModal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Xác nhận huỷ lịch làm việc"
        cancelLabel="Đóng"
        confirmLabel="Xác nhận huỷ"
        confirmVariant="danger"
        confirmLoading={cancelScheduleMutation.isPending}
        onConfirm={() => void handleConfirmCancel()}
        error={cancelError}
        reasonLabel="Lý do huỷ"
        reasonId="schedule-cancel-reason"
        reasonPlaceholder="Nhập lý do huỷ ca làm việc..."
        reasonValue={cancelReason}
        onReasonChange={setCancelReason}
      >
        <Alert tone="warning">
          Số lịch hẹn còn hiệu lực có thể bị ảnh hưởng:{' '}
          <strong data-testid="affected-appointments-count">{affectedAppointmentsCount}</strong>{' '}
          (hệ thống không tự động huỷ lịch hẹn của bệnh nhân).
        </Alert>
      </ConfirmModal>
    </StaffShell>
  );
}
