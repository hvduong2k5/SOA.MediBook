import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import { providerApi } from '@/api/endpoints/provider';
import type {
  CreateDoctorScheduleRequest,
  DoctorLeave,
  DoctorLeaveStatus,
  DoctorSchedule,
  DoctorScheduleStatus,
  PatchDoctorScheduleRequest,
} from '@/api/types';
import {
  Alert,
  Button,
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
  type BadgeTone,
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

  const branchId = user?.branchId ?? null;
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const canManageAll = user?.permissions.includes('doctor.schedule.manage.all') ?? false;
  const canManageSelf =
    (user?.permissions.includes('doctor.schedule.manage.self') ?? false) && Boolean(user?.doctorId);
  const canCreateLeave =
    (user?.permissions.includes('doctor.leave.create.self') ?? false) && Boolean(user?.doctorId);
  const canReviewLeave = user?.permissions.includes('doctor.leave.review') ?? false;

  const canManageSchedule = (doctorId?: string | null) =>
    canManageAll || (canManageSelf && Boolean(doctorId) && doctorId === user?.doctorId);

  const [weekStart, setWeekStart] = useState(() => startOfWeekIso(ictToday()));
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(user?.doctorId ?? '');
  const [editingSchedule, setEditingSchedule] = useState<DoctorSchedule | null>(null);

  // Schedule form state
  const [shiftId, setShiftId] = useState('');
  const [applyDate, setApplyDate] = useState(() => ictToday());
  const [roomId, setRoomId] = useState('');
  const [specialtyId, setSpecialtyId] = useState('');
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

  const doctorsQuery = useQuery({
    queryKey: ['provider-schedules', 'doctors', branchId],
    queryFn: () => catalogApi.listDoctors({ branchId: branchId ?? undefined, pageSize: 100 }),
    enabled: Boolean(branchId),
  });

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

  // Set sensible defaults when lists load (create mode only)
  useEffect(() => {
    if (!editingSchedule && shifts.length > 0 && !shiftId) {
      setShiftId(shifts[0]!.shiftId);
    }
  }, [editingSchedule, shiftId, shifts]);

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
      setCancelError(null);
      setEditingSchedule(null);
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
    setRoomId(schedule.roomId ?? '');
    setSpecialtyId(schedule.specialtyId ?? '');
    setFormError(null);
    setFormSuccess(null);
  };

  const resetToCreateMode = () => {
    setEditingSchedule(null);
    setShiftId(activeShifts[0]?.shiftId ?? '');
    setApplyDate(ictToday());
    setRoomId(rooms[0]?.roomId ?? '');
    setSpecialtyId(doctorSpecialties[0]?.specialtyId ?? '');
    setIdempotencyKey(generateUuid());
    setFormError(null);
    setFormSuccess(null);
  };

  const buildCreatePayload = (status: 'DRAFT' | 'PUBLISHED'): CreateDoctorScheduleRequest => {
    const chosenShift = activeShifts.find((s) => s.shiftId === shiftId) ?? activeShifts[0];
    const startClock = (chosenShift?.startsAtTime ?? '08:00').slice(0, 5);
    const endClock = (chosenShift?.endsAtTime ?? '12:00').slice(0, 5);
    return {
      doctorId: effectiveDoctorId,
      branchId: branchId!,
      specialtyId: specialtyId || doctorSpecialties[0]?.specialtyId || '',
      roomId: roomId || undefined,
      shiftId: chosenShift?.shiftId || undefined,
      startsAt: ictDateTimeUtc(applyDate, startClock),
      endsAt: ictDateTimeUtc(applyDate, endClock),
      status,
    };
  };

  const handleSaveDraft = async () => {
    if (!canManageSchedule(effectiveDoctorId) || !branchId) return;
    setFormError(null);
    setFormSuccess(null);
    try {
      await createScheduleMutation.mutateAsync({
        body: buildCreatePayload('DRAFT'),
        key: idempotencyKey,
      });
      setFormSuccess('Đã lưu nháp lịch làm việc.');
    } catch {
      // handled in onError
    }
  };

  const handleSaveAndPublish = async () => {
    if (!canManageSchedule(effectiveDoctorId) || !branchId) return;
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
    setFormError(null);
    setFormSuccess(null);

    const patch: PatchDoctorScheduleRequest = {};
    if (roomId && roomId !== (editingSchedule.roomId ?? '')) {
      patch.roomId = roomId;
    }
    if (specialtyId && specialtyId !== (editingSchedule.specialtyId ?? '')) {
      patch.specialtyId = specialtyId;
    }
    if (shiftId && shiftId !== (editingSchedule.shiftId ?? '')) {
      patch.shiftId = shiftId;
      const chosenShift = activeShifts.find((s) => s.shiftId === shiftId);
      if (chosenShift) {
        patch.startsAt = ictDateTimeUtc(applyDate, chosenShift.startsAtTime.slice(0, 5));
        patch.endsAt = ictDateTimeUtc(applyDate, chosenShift.endsAtTime.slice(0, 5));
      }
    } else if (applyDate !== ictDateOf(editingSchedule.startsAt)) {
      const chosenShift = activeShifts.find((s) => s.shiftId === shiftId);
      patch.startsAt = ictDateTimeUtc(
        applyDate,
        chosenShift?.startsAtTime.slice(0, 5) ?? formatClockIct(editingSchedule.startsAt),
      );
      patch.endsAt = ictDateTimeUtc(
        applyDate,
        chosenShift?.endsAtTime.slice(0, 5) ?? formatClockIct(editingSchedule.endsAt),
      );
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
    () => (schedulesQuery.data?.items ?? []).filter((s) => s.status !== 'CANCELLED'),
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

      {/* Thanh điều hướng tuần + chọn bác sĩ (Admin) */}
      <section className="patient-panel" aria-label="Điều hướng tuần">
        <div className="reception-section-head">
          <div className="doctor-schedules-week-nav">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setWeekStart((prev) => addDaysIso(prev, -7))}
            >
              Tuần trước
            </Button>
            <strong data-testid="week-label">{formatWeekRangeVi(weekStart)}</strong>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setWeekStart((prev) => addDaysIso(prev, 7))}
            >
              Tuần sau
            </Button>
          </div>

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
        </div>

        {schedulesQuery.data && schedulesQuery.data.total > schedulesQuery.data.items.length && (
          <Alert tone="warning">
            <span data-testid="schedule-truncated-note">
              Hiển thị {schedulesQuery.data.items.length}/{schedulesQuery.data.total} lịch trong tuần.
            </span>
          </Alert>
        )}
      </section>

      {/* Lưới lịch tuần */}
      <section className="patient-panel" aria-label="Lưới lịch tuần">
        {schedulesQuery.isLoading && <Skeleton height="200px" />}

        {schedulesQuery.isError && (
          <ErrorState
            title="Không thể tải lịch làm việc"
            onRetry={() => void schedulesQuery.refetch()}
          />
        )}

        {schedulesQuery.isSuccess && schedules.length === 0 && (
          <EmptyState
            title="Tuần này chưa có lịch"
            description="Chọn ca làm việc ở khung bên dưới để tạo lịch nháp hoặc phát hành."
          />
        )}

        {schedulesQuery.isSuccess && schedules.length > 0 && (
          <div className="history-table-wrap">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Bác sĩ</th>
                  {days.map((day) => (
                    <th key={day}>{formatDateVi(day)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayedDoctors.map((doc) => {
                  const docSchedules = schedules.filter((s) => s.doctorId === doc.id);
                  const docLeaves = leaves.filter((l) => l.doctorId === doc.id);
                  return (
                    <tr key={doc.id} data-testid={`schedule-row-${doc.id}`}>
                      <td>
                        <strong>{doc.fullName}</strong>
                      </td>
                      {days.map((day) => {
                        const cellSchedules = docSchedules.filter(
                          (s) => ictDateOf(s.startsAt) === day,
                        );
                        const cellLeaves = docLeaves.filter((l) => {
                          const startDay = ictDateOf(l.startsAt);
                          const endDay = ictDateOf(l.endsAt);
                          return day >= startDay && day <= endDay;
                        });
                        return (
                          <td key={day} data-testid={`schedule-cell-${doc.id}-${day}`}>
                            <div className="doctor-schedules-cell">
                              {cellSchedules.map((sch) => {
                                const meta = SCHEDULE_STATUS_META[sch.status];
                                return (
                                  <button
                                    key={sch.scheduleId}
                                    type="button"
                                    data-testid={`schedule-block-${sch.scheduleId}`}
                                    className="doctor-schedule-block"
                                    onClick={() => openEditSchedule(sch)}
                                  >
                                    <span className="doctor-schedule-block__time">
                                      {formatClockIct(sch.startsAt)}–{formatClockIct(sch.endsAt)}
                                    </span>
                                    <StatusBadge label={meta.label} tone={meta.tone} />
                                  </button>
                                );
                              })}
                              {cellLeaves.map((leave: DoctorLeave) => {
                                const meta = LEAVE_STATUS_META[leave.status];
                                return (
                                  <div key={leave.leaveId} className="doctor-schedule-leave-pill">
                                    <StatusBadge label={meta.label} tone={meta.tone} />
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="appointments-split">
        {/* Form tạo / sửa ca làm việc */}
        {canManageSchedule(editingSchedule?.doctorId ?? effectiveDoctorId) && (
          <section
            className="patient-panel"
            data-testid="schedule-form"
            aria-label="Biểu mẫu ca làm việc"
          >
            <div className="reception-section-head">
              <h2 className="patient-panel__title">
                {editingSchedule ? 'Chỉnh sửa ca làm việc' : 'Đăng ký / Tạo ca làm việc'}
              </h2>
              {editingSchedule && (
                <Button type="button" size="sm" variant="ghost" onClick={resetToCreateMode}>
                  + Tạo ca mới
                </Button>
              )}
            </div>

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
                  onChange={(e) => setShiftId(e.target.value)}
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
                      Lưu & phát hành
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
                        Phát hành
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="danger"
                      onClick={() => {
                        setCancelReason('');
                        setCancelError('Lý do huỷ là bắt buộc');
                        setCancelOpen(true);
                      }}
                    >
                      Huỷ lịch
                    </Button>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Quản lý nghỉ phép */}
        <section className="patient-panel" aria-label="Nghỉ phép của bác sĩ">
          <h2 className="patient-panel__title">Đơn nghỉ phép</h2>

          {leaveFeedback && (
            <div className="auth-card__alert">
              <Alert tone={leaveFeedback.tone}>{leaveFeedback.text}</Alert>
            </div>
          )}

          {canCreateLeave && (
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
                <Button type="submit" disabled={createLeaveMutation.isPending}>
                  Gửi đơn nghỉ phép
                </Button>
              </div>
            </form>
          )}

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
      </div>

      {/* Modal xác nhận huỷ ca làm việc */}
      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Xác nhận huỷ lịch làm việc"
      >
        <form className="reception-modal-form" onSubmit={(e) => void handleConfirmCancel(e)}>
          <Alert tone="warning">
            Số lịch hẹn còn hiệu lực có thể bị ảnh hưởng:{' '}
            <strong data-testid="affected-appointments-count">
              {affectedAppointmentsCount}
            </strong>{' '}
            (hệ thống không tự động huỷ lịch hẹn của bệnh nhân).
          </Alert>

          {cancelError && <Alert tone="danger">{cancelError}</Alert>}

          <FormField id="schedule-cancel-reason" label="Lý do huỷ">
            <Input
              id="schedule-cancel-reason"
              placeholder="Nhập lý do huỷ ca làm việc..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </FormField>

          <div className="reception-verify-actions">
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
              Đóng
            </Button>
            <Button type="submit" variant="danger" disabled={cancelScheduleMutation.isPending}>
              Xác nhận huỷ
            </Button>
          </div>
        </form>
      </Modal>
    </StaffShell>
  );
}
