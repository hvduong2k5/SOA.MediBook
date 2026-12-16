import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import { providerApi } from '@/api/endpoints/provider';
import { ApiError } from '@/api/errors';
import type { DoctorLeave, DoctorSchedule } from '@/api/types';
import {
  Alert,
  Button,
  ErrorState,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
  Skeleton,
  StaffShell,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { AffectedAppointmentsSection } from '@/components/schedule/AffectedAppointmentsSection';
import {
  addDaysIso,
  formatClockIct,
  formatDateVi,
  ictDateOf,
  ictDateTimeUtc,
  ictToday,
  startOfWeekIso,
  weekDates,
} from '@/lib/clinicTime';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

type ScheduleTab = 'schedules' | 'shifts' | 'leaves' | 'holidays';

const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

function weekdayVi(isoDate: string): string {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return WEEKDAY_LABELS[(day + 6) % 7] ?? '';
}

function formatDateTimeVi(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminSchedulesPage() {
  usePageMeta(
    'Quản lý ca, lịch và ngày lễ',
    'Thiết lập ca làm việc, lịch bác sĩ, duyệt nghỉ phép và cấu hình ngày lễ toàn hệ thống.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [activeTab, setActiveTab] = useState<ScheduleTab>('schedules');
  const [filterDoctorId, setFilterDoctorId] = useState('');
  const [filterBranchId, setFilterBranchId] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  // Schedule create/publish form
  const [schedDoctorId, setSchedDoctorId] = useState('');
  const [schedBranchId, setSchedBranchId] = useState('');
  const [schedDate, setSchedDate] = useState(ictToday());
  const [schedShiftId, setSchedShiftId] = useState('');
  const [schedStartTime, setSchedStartTime] = useState('08:00');
  const [schedEndTime, setSchedEndTime] = useState('12:00');
  const [schedRoomId, setSchedRoomId] = useState('');
  const [schedSpecialtyId, setSchedSpecialtyId] = useState('');
  const [schedReason, setSchedReason] = useState('');
  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(null);
  const [scheduleFormOpen, setScheduleFormOpen] = useState(false);
  const [shiftFormOpen, setShiftFormOpen] = useState(false);
  const [scheduleFormError, setScheduleFormError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<DoctorSchedule | null>(null);
  const [cancelReason, setCancelReason] = useState('Điều chỉnh lịch phân công phòng khám');

  // Week toolbar (AD03)
  const [weekStart, setWeekStart] = useState(() => startOfWeekIso(ictToday()));
  const [rangeFrom, setRangeFrom] = useState(() => startOfWeekIso(ictToday()));
  const [rangeTo, setRangeTo] = useState(() => addDaysIso(startOfWeekIso(ictToday()), 6));

  // Work shift form
  const [shiftCode, setShiftCode] = useState('');
  const [shiftBranchId, setShiftBranchId] = useState('');
  const [shiftName, setShiftName] = useState('');
  const [shiftStart, setShiftStart] = useState('07:30:00');
  const [shiftEnd, setShiftEnd] = useState('11:30:00');
  const [shiftDuration, setShiftDuration] = useState('20');

  // Leave decision modal
  const [leaveTarget, setLeaveTarget] = useState<{
    leave: DoctorLeave;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [leaveReason, setLeaveReason] = useState('');

  // Holiday form
  const [holidayDate, setHolidayDate] = useState('2026-09-02');
  const [holidayName, setHolidayName] = useState('');
  const [holidayDesc, setHolidayDesc] = useState('');

  const doctorsQuery = useQuery({
    queryKey: ['admin', 'schedules', 'doctors'],
    queryFn: () => adminCatalogApi.listDoctors(),
    enabled: Boolean(user),
  });

  const branchesQuery = useQuery({
    queryKey: ['admin', 'schedules', 'branches'],
    queryFn: () => adminCatalogApi.listBranches(),
    enabled: Boolean(user),
  });

  const shiftsQuery = useQuery({
    queryKey: ['admin', 'schedules', 'shifts', filterBranchId],
    queryFn: () => providerApi.listWorkShifts({ branchId: filterBranchId || undefined }),
    enabled: Boolean(user),
  });

  const schedulesQuery = useQuery({
    queryKey: ['admin', 'schedules', 'list', filterDoctorId, filterBranchId],
    queryFn: () =>
      providerApi.listSchedules({
        doctorId: filterDoctorId || undefined,
        branchId: filterBranchId || undefined,
      }),
    enabled: Boolean(user),
  });

  const leavesQuery = useQuery({
    queryKey: ['admin', 'schedules', 'leaves', filterDoctorId],
    queryFn: () => providerApi.listLeaves({ doctorId: filterDoctorId || undefined }),
    enabled: Boolean(user),
  });

  const holidaysQuery = useQuery({
    queryKey: ['admin', 'schedules', 'holidays', filterBranchId],
    queryFn: () => providerApi.listHolidays({ branchId: filterBranchId || undefined }),
    enabled: Boolean(user),
  });

  const doctors = useMemo(() => doctorsQuery.data?.items ?? [], [doctorsQuery.data?.items]);
  const branches = useMemo(() => branchesQuery.data?.items ?? [], [branchesQuery.data?.items]);
  const shifts = useMemo(() => shiftsQuery.data?.items ?? [], [shiftsQuery.data?.items]);
  const activeShifts = useMemo(() => shifts.filter((s) => s.status === 'ACTIVE'), [shifts]);
  const schedules = useMemo(() => schedulesQuery.data?.items ?? [], [schedulesQuery.data?.items]);
  const leaves = useMemo(() => leavesQuery.data?.items ?? [], [leavesQuery.data?.items]);
  const holidays = useMemo(() => holidaysQuery.data?.items ?? [], [holidaysQuery.data?.items]);

  const doctorMap = useMemo(() => new Map(doctors.map((d) => [d.id, d])), [doctors]);
  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);

  const invalidateAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'schedules'] });
  };

  const effectiveDocId = schedDoctorId || doctors[0]?.id || '';
  const effectiveBranchId = schedBranchId || branches[0]?.id || '';
  // Ca thuộc cơ sở đang chọn trong form (mỗi cơ sở có bộ ca mã giống nhau như SHIFT_AM/PM/EVENING).
  const formShifts = useMemo(
    () =>
      activeShifts.filter(
        (s) => !effectiveBranchId || s.branchId === effectiveBranchId,
      ),
    [activeShifts, effectiveBranchId],
  );
  const effectiveShift =
    schedShiftId === '__none__'
      ? undefined
      : (formShifts.find((s) => s.shiftId === schedShiftId) ??
        formShifts.find((s) => s.branchId === effectiveBranchId) ??
        formShifts[0]);

  const specialtiesQuery = useQuery({
    queryKey: ['admin', 'schedules', 'specialties'],
    queryFn: () => adminCatalogApi.listSpecialties(),
    enabled: Boolean(user),
  });
  const specialties = useMemo(
    () => specialtiesQuery.data?.items ?? [],
    [specialtiesQuery.data?.items],
  );
  const specialtyMap = useMemo(() => new Map(specialties.map((s) => [s.id, s])), [specialties]);

  const roomsQuery = useQuery({
    queryKey: ['admin', 'schedules', 'rooms', effectiveBranchId],
    queryFn: () => adminCatalogApi.listRooms({ branchId: effectiveBranchId || undefined }),
    enabled: Boolean(user) && Boolean(effectiveBranchId),
  });
  const rooms = useMemo(() => roomsQuery.data?.items ?? [], [roomsQuery.data?.items]);

  const effectiveSpecialtyId =
    schedSpecialtyId ||
    doctorMap.get(effectiveDocId)?.specialtyIds[0] ||
    specialties[0]?.id ||
    '30000000-0000-4000-8000-000000000001';

  const weekDayStrs = useMemo(() => weekDates(weekStart), [weekStart]);
  const isCurrentWeek = weekStart === startOfWeekIso(ictToday());
  const holidayDateSet = useMemo(() => {
    const scopeBranchId = filterBranchId || effectiveBranchId;
    return new Set(
      holidays
        .filter((h) => !h.branchId || !scopeBranchId || h.branchId === scopeBranchId)
        .map((h) => h.holidayDate),
    );
  }, [holidays, filterBranchId, effectiveBranchId]);

  const schedulesByDay = useMemo(() => {
    const map = new Map<string, DoctorSchedule[]>();
    for (const day of weekDayStrs) map.set(day, []);
    for (const s of schedules) {
      const day = ictDateOf(s.startsAt);
      if (map.has(day)) map.get(day)!.push(s);
    }
    return map;
  }, [schedules, weekDayStrs]);

  const hasLeaveConflict = (s: DoctorSchedule) =>
    leaves.some(
      (lv) =>
        lv.doctorId === s.doctorId &&
        (lv.status === 'APPROVED' || lv.status === 'PENDING') &&
        new Date(lv.startsAt).getTime() < new Date(s.endsAt).getTime() &&
        new Date(lv.endsAt).getTime() > new Date(s.startsAt).getTime(),
    );

  const selectedSchedule =
    schedules.find((s) => s.scheduleId === selectedScheduleId) ?? null;
  const pendingLeaves = useMemo(() => leaves.filter((lv) => lv.status === 'PENDING'), [leaves]);

  // Đồng bộ khung giờ của form theo ca đang chọn (trừ khi đang xem một ô ca đã chọn).
  useEffect(() => {
    if (selectedScheduleId || !effectiveShift) return;
    setSchedStartTime(effectiveShift.startsAtTime.slice(0, 5));
    setSchedEndTime(effectiveShift.endsAtTime.slice(0, 5));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveShift?.shiftId, selectedScheduleId]);

  // Lỗi trong popup chỉ thuộc popup đó: mở popup mới (hủy lịch / quyết định nghỉ) thì xóa lỗi cũ.
  useEffect(() => {
    if (cancelTarget) setCancelError(null);
  }, [cancelTarget]);
  useEffect(() => {
    if (leaveTarget) setLeaveError(null);
  }, [leaveTarget]);

  const selectScheduleCell = (s: DoctorSchedule) => {
    setSelectedScheduleId(s.scheduleId);
    setSchedDoctorId(s.doctorId);
    setSchedBranchId(s.branchId);
    setSchedDate(ictDateOf(s.startsAt));
    setSchedStartTime(formatClockIct(s.startsAt));
    setSchedEndTime(formatClockIct(s.endsAt));
    if (s.shiftId && activeShifts.some((sh) => sh.shiftId === s.shiftId)) setSchedShiftId(s.shiftId);
    else setSchedShiftId('__none__');
    if (s.specialtyId) setSchedSpecialtyId(s.specialtyId);
    setSchedRoomId(s.roomId ?? '');
    setSchedReason('');
  };

  const createScheduleMutation = useMutation({
    mutationFn: async (publishImmediately: boolean) => {
      if (!effectiveDocId || !effectiveBranchId) {
        throw new Error('Vui lòng chọn bác sĩ và cơ sở.');
      }
      const created = await providerApi.createSchedule(
        {
          doctorId: effectiveDocId,
          branchId: effectiveBranchId,
          specialtyId: effectiveSpecialtyId,
          ...(schedRoomId ? { roomId: schedRoomId } : {}),
          ...(effectiveShift?.shiftId ? { shiftId: effectiveShift.shiftId } : {}),
          startsAt: ictDateTimeUtc(schedDate, schedStartTime),
          endsAt: ictDateTimeUtc(schedDate, schedEndTime),
        },
        generateUuid(),
      );
      if (publishImmediately) {
        await providerApi.publishSchedule(created.data.scheduleId, created.data.scheduleVersion);
      }
      return { publishImmediately };
    },
    onSuccess: async (res) => {
      setScheduleFormOpen(false);
      setScheduleFormError(null);
      setFeedback({
        tone: 'success',
        text: res.publishImmediately
          ? 'Đã tạo và Publish lịch bác sĩ (phát sự kiện DoctorScheduleChanged tới Scheduling).'
          : 'Đã lưu bản nháp lịch bác sĩ.',
      });
      await invalidateAll();
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Không thể lưu lịch bác sĩ.';
      setScheduleFormError(msg);
      setFeedback({ tone: 'danger', text: msg });
    },
  });

  const publishScheduleMutation = useMutation({
    mutationFn: (schedule: DoctorSchedule) => providerApi.publishSchedule(schedule.scheduleId, schedule.scheduleVersion),
    onSuccess: async () => {
      setScheduleFormOpen(false);
      setScheduleFormError(null);
      setFeedback({
        tone: 'success',
        text: 'Đã Publish lịch và phát sự kiện DoctorScheduleChanged tới Scheduling.',
      });
      await invalidateAll();
    },
    onError: async (err) => {
      const msg = err instanceof ApiError &&
        (err.code === 'STALE_RESOURCE_VERSION' || err.code === 'RESOURCE_VERSION_REQUIRED')
        ? 'Lịch đã thay đổi. Kiểm tra danh sách mới trước khi phát hành lại.'
        : err instanceof Error ? err.message : 'Không thể phát hành lịch.';
      setScheduleFormError(msg);
      setFeedback({ tone: 'danger', text: msg });
      await invalidateAll();
    },
  });

  const cancelScheduleMutation = useMutation({
    mutationFn: async () => {
      if (!cancelTarget) return;
      if (cancelReason.trim().length < 3) throw new Error('Nhập lý do hủy có ít nhất 3 ký tự.');
      await providerApi.cancelSchedule(cancelTarget.scheduleId, cancelReason.trim(), cancelTarget.scheduleVersion);
    },
    onSuccess: async () => {
      setCancelTarget(null);
      setFeedback({
        tone: 'success',
        text: 'Đã hủy lịch nguồn (không tự động hủy các confirmed appointment hiện có).',
      });
      await invalidateAll();
    },
    onError: async (err) => {
      const msg = err instanceof ApiError &&
        (err.code === 'STALE_RESOURCE_VERSION' || err.code === 'RESOURCE_VERSION_REQUIRED')
        ? 'Lịch đã thay đổi. Đóng hộp thoại rồi chọn lại lịch từ danh sách mới.'
        : err instanceof Error ? err.message : 'Không thể hủy lịch.';
      setCancelError(msg);
      setFeedback({ tone: 'danger', text: msg });
      await invalidateAll();
    },
  });

  const createShiftMutation = useMutation({
    mutationFn: async () => {
      const branchId = shiftBranchId || effectiveBranchId;
      if (!shiftCode.trim() || !shiftName.trim() || !branchId) {
        throw new Error('Vui lòng nhập mã ca, tên ca và chọn cơ sở.');
      }
      return providerApi.createWorkShift(
        {
          branchId,
          shiftCode: shiftCode.trim(),
          shiftName: shiftName.trim(),
          startsAtTime: shiftStart,
          endsAtTime: shiftEnd,
          slotDurationMinutes: Number(shiftDuration) || 20,
        },
        generateUuid(),
      );
    },
    onSuccess: async (res) => {
      setShiftFormOpen(false);
      setShiftCode('');
      setShiftName('');
      if (res.data.branchId) setFilterBranchId(res.data.branchId);
      setFeedback({ tone: 'success', text: 'Đã tạo ca làm việc mới.' });
      await invalidateAll();
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Không thể tạo ca làm việc.',
      });
    },
  });

  const toggleShiftMutation = useMutation({
    mutationFn: (vars: { shiftId: string; status: 'ACTIVE' | 'INACTIVE' }) =>
      providerApi.updateWorkShift(vars.shiftId, { status: vars.status }),
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: 'Đã cập nhật trạng thái ca làm việc.' });
      await invalidateAll();
    },
  });

  const decideLeaveMutation = useMutation({
    mutationFn: async () => {
      if (!leaveTarget) return;
      if (!leaveReason.trim()) throw new Error('Vui lòng nhập lý do phê duyệt / từ chối.');
      await providerApi.decideLeave(leaveTarget.leave.leaveId, {
        decision: leaveTarget.decision,
        reason: leaveReason.trim(),
      });
    },
    onSuccess: async () => {
      setLeaveTarget(null);
      setLeaveReason('');
      setFeedback({
        tone: 'success',
        text: 'Đã xử lý đơn nghỉ phép, ghi nhận lý do và gửi thông báo.',
      });
      await invalidateAll();
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Không thể xử lý đơn nghỉ phép.';
      setLeaveError(msg);
      setFeedback({ tone: 'danger', text: msg });
    },
  });

  const createHolidayMutation = useMutation({
    mutationFn: async () => {
      if (!holidayName.trim() || !holidayDate) {
        throw new Error('Vui lòng nhập ngày và tên ngày lễ.');
      }
      return providerApi.createHoliday(
        {
          branchId: filterBranchId || null,
          holidayDate,
          name: holidayName.trim(),
          description: holidayDesc.trim() || undefined,
        },
        generateUuid(),
      );
    },
    onSuccess: async () => {
      setHolidayName('');
      setHolidayDesc('');
      setFeedback({
        tone: 'success',
        text: 'Đã thêm ngày lễ; các slot trong ngày lễ sẽ được đánh dấu block.',
      });
      await invalidateAll();
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof ApiError ? err.message : 'Không thể tạo ngày lễ.',
      });
    },
  });

  const deleteHolidayMutation = useMutation({
    mutationFn: (holidayId: string) => providerApi.deleteHoliday(holidayId),
    onSuccess: async () => {
      setFeedback({ tone: 'success', text: 'Đã xóa ngày lễ.' });
      await invalidateAll();
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const roleLabel = getStaffRoleLabel(user);

  return (
    <StaffShell
      roleLabel={roleLabel}
      contextLabel="Provider Schedules · GLOBAL"
      pageTitle="Quản lý ca, lịch và ngày lễ"
      navItems={navItems}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <div className="patient-page">
        <PageHeader
          breadcrumbs={[
            { label: 'Provider' },
            { label: 'Resource' },
            { label: 'Lịch nguồn, nghỉ và ngày lễ' },
          ]}
          title="Lịch nguồn, nghỉ và ngày lễ"
          subtitle="Điều phối ca khám, nghỉ phép và xung đột slot/lịch hẹn."
          actions={<span className="catalog-feature-badge">AD03</span>}
        />

        {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <section className="ui-card patient-panel schedule-toolbar" aria-label="Bộ lọc lịch và tuần hiển thị">
          <div className="schedule-week-nav patient-actions-row">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const next = addDaysIso(weekStart, -7);
                setWeekStart(next);
                setRangeFrom(next);
                setRangeTo(addDaysIso(next, 6));
              }}
            >
              ← Tuần trước
            </Button>
            <Button
              size="sm"
              variant={isCurrentWeek ? 'primary' : 'secondary'}
              onClick={() => {
                const next = startOfWeekIso(ictToday());
                setWeekStart(next);
                setRangeFrom(next);
                setRangeTo(addDaysIso(next, 6));
              }}
            >
              Tuần này
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const next = addDaysIso(weekStart, 7);
                setWeekStart(next);
                setRangeFrom(next);
                setRangeTo(addDaysIso(next, 6));
              }}
            >
              Tuần sau →
            </Button>
          </div>
          <form
            className="schedule-filter-bar"
            onSubmit={(e) => {
              e.preventDefault();
              if (rangeFrom) {
                const monday = startOfWeekIso(rangeFrom);
                setWeekStart(monday);
                setRangeFrom(monday);
                setRangeTo(addDaysIso(monday, 6));
              }
            }}
          >
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="sched-filter-doctor">
                Bác sĩ
              </label>
              <select
                id="sched-filter-doctor"
                aria-label="Lọc theo bác sĩ"
                className="ui-input"
                value={filterDoctorId}
                onChange={(e) => setFilterDoctorId(e.target.value)}
              >
                <option value="">Tất cả bác sĩ</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="sched-filter-branch">
                Cơ sở
              </label>
              <select
                id="sched-filter-branch"
                aria-label="Lọc theo cơ sở"
                className="ui-input"
                value={filterBranchId}
                onChange={(e) => setFilterBranchId(e.target.value)}
              >
                <option value="">Tất cả cơ sở</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="sched-range-from">
                Từ ngày
              </label>
              <input
                id="sched-range-from"
                className="ui-input"
                type="date"
                value={rangeFrom}
                onChange={(e) => setRangeFrom(e.target.value)}
              />
            </div>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="sched-range-to">
                Đến ngày
              </label>
              <input
                id="sched-range-to"
                className="ui-input"
                type="date"
                value={rangeTo}
                onChange={(e) => setRangeTo(e.target.value)}
              />
            </div>
            <div className="catalog-filter-bar__action">
              <Button type="submit" variant="primary">
                Áp dụng
              </Button>
            </div>
          </form>
        </section>

        <div className="doctor-workspace-grid">
          <div className="patient-stack">
            <section className="ui-card patient-panel" aria-label="Lịch nguồn">
              <div className="patient-panel__head">
                <div>
                  <h2 className="patient-panel__title">Lịch nguồn</h2>
                  <p className="patient-panel__meta">
                    Nhấp vào ô ca khám để chỉnh sửa • Tuần {formatDateVi(weekStart)} –{' '}
                    {formatDateVi(addDaysIso(weekStart, 6))}
                  </p>
                </div>
                <div className="patient-actions-row" aria-label="Chú thích trạng thái lịch">
                  <StatusBadge label="PUBLISHED" tone="success" />
                  <StatusBadge label="DRAFT" tone="warning" />
                  <StatusBadge label="NGHỈ LỄ" tone="neutral" />
                  <span className="schedule-conflict-legend">● Xung đột</span>
                </div>
              </div>

              <div className="patient-tabs" role="tablist" aria-label="Phân hệ lịch nguồn">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'schedules'}
                  className={`patient-tab${activeTab === 'schedules' ? ' patient-tab--active' : ''}`}
                  onClick={() => setActiveTab('schedules')}
                >
                  Lịch bác sĩ
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'shifts'}
                  className={`patient-tab${activeTab === 'shifts' ? ' patient-tab--active' : ''}`}
                  onClick={() => setActiveTab('shifts')}
                >
                  Ca làm việc
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'leaves'}
                  className={`patient-tab${activeTab === 'leaves' ? ' patient-tab--active' : ''}`}
                  onClick={() => setActiveTab('leaves')}
                >
                  Nghỉ phép
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'holidays'}
                  className={`patient-tab${activeTab === 'holidays' ? ' patient-tab--active' : ''}`}
                  onClick={() => setActiveTab('holidays')}
                >
                  Ngày lễ
                </button>
              </div>

              {activeTab === 'schedules' ? (
                <>
                <div className="schedule-add-row">
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => {
                      setSelectedScheduleId(null);
                      setSchedShiftId('');
                      setSchedReason('');
                      setScheduleFormError(null);
                      setScheduleFormOpen(true);
                    }}
                  >
                    + Thêm ca khám
                  </Button>
                </div>
                {schedulesQuery.isPending ? (
                  <Skeleton height="220px" />
                ) : schedulesQuery.isError ? (
                  <ErrorState
                    title="Không tải được lịch bác sĩ"
                    onRetry={() => void schedulesQuery.refetch()}
                  />
                ) : (
                  <div className="schedule-week-grid" role="grid" aria-label="Lưới ca khám theo tuần">
                    {weekDayStrs.map((day, idx) => {
                      const daySchedules = schedulesByDay.get(day) ?? [];
                      const isHoliday = holidayDateSet.has(day);
                      return (
                        <div key={day} className="schedule-day" role="columnheader">
                          <div className="schedule-day__head">
                            <div className="schedule-day__label">{WEEKDAY_LABELS[idx]}</div>
                            <div className="schedule-day__date">{`${day.slice(8, 10)}/${day.slice(5, 7)}`}</div>
                          </div>
                          <div className="schedule-day__cells">
                            {daySchedules.map((s) => {
                              const conflict = hasLeaveConflict(s);
                              const isSelected = s.scheduleId === selectedScheduleId;
                              const cellLabel = `${doctorMap.get(s.doctorId)?.fullName ?? s.doctorId} ${formatClockIct(s.startsAt)}–${formatClockIct(s.endsAt)} ${s.status}${conflict ? ' xung đột' : ''}`;
                              return (
                                <div key={s.scheduleId} className="schedule-cell-wrap">
                                <button
                                  type="button"
                                  aria-label={`Ca khám ${cellLabel}`}
                                  aria-pressed={isSelected}
                                  className={`schedule-cell${conflict ? ' schedule-cell--conflict' : ''}${isSelected ? ' schedule-cell--selected' : ''}`}
                                  onClick={() => selectScheduleCell(s)}
                                >
                                  <span className="schedule-cell__time">
                                    {formatClockIct(s.startsAt)}–{formatClockIct(s.endsAt)}
                                    {conflict ? <span className="schedule-cell__dot" aria-hidden="true" /> : null}
                                  </span>
                                  <span className="schedule-cell__lines">
                                    <span className="schedule-cell__meta">
                                      {s.roomId
                                        ? (rooms.find((r) => r.roomId === s.roomId)?.roomCode ?? 'PT')
                                        : '—'}
                                    </span>
                                    <span className="schedule-cell__meta">
                                      {s.specialtyId
                                        ? (specialtyMap.get(s.specialtyId)?.name ?? 'CK')
                                        : '—'}
                                    </span>
                                    <span className="schedule-cell__meta">
                                      {doctorMap.get(s.doctorId)?.fullName ?? s.doctorId.slice(0, 8)}
                                    </span>
                                  </span>
                                  <StatusBadge
                                    label={s.status}
                                    tone={
                                      s.status === 'PUBLISHED'
                                        ? 'success'
                                        : s.status === 'DRAFT'
                                          ? 'warning'
                                          : 'neutral'
                                    }
                                  />
                                </button>
                                {s.status !== 'CANCELLED' ? (
                                <button
                                  type="button"
                                  className="schedule-cell__edit"
                                  aria-label={`Chỉnh sửa ca ${cellLabel}`}
                                  title="Chỉnh sửa ca / lịch"
                                  onClick={() => {
                                    selectScheduleCell(s);
                                    setScheduleFormError(null);
                                    setScheduleFormOpen(true);
                                  }}
                                >
                                  ✎
                                </button>
                                ) : null}
                                </div>
                              );
                            })}
                            {isHoliday ? (
                              <button
                                type="button"
                                className="schedule-cell schedule-cell--holiday"
                                aria-label={`Ngày lễ ${formatDateVi(day)}`}
                                onClick={() => {
                                  setSelectedScheduleId(null);
                                  setSchedDate(day);
                                }}
                              >
                                <span className="schedule-cell__time">— • Nghỉ lễ</span>
                                <StatusBadge label="NGHỈ LỄ" tone="neutral" />
                              </button>
                            ) : null}
                            {daySchedules.length === 0 && !isHoliday ? (
                              <button
                                type="button"
                                className="schedule-cell schedule-cell--empty"
                                aria-label={`Tạo ca ngày ${formatDateVi(day)}`}
                                onClick={() => {
                                  setSelectedScheduleId(null);
                                  setSchedShiftId('');
                                  setSchedDate(day);
                                  setSchedReason('');
                                  setScheduleFormError(null);
                                  setScheduleFormOpen(true);
                                }}
                              >
                                +
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
                }
                </>
              ) : null}

              {activeTab === 'shifts' ? (
                <div className="patient-stack">
                  <div className="schedule-add-row">
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => {
                        setShiftBranchId(filterBranchId || branches[0]?.id || '');
                        setShiftFormOpen(true);
                      }}
                    >
                      + Thêm ca làm việc
                    </Button>
                  </div>
                  <div className="patient-table-wrap">
                    <table className="patient-table">
                      <thead>
                        <tr>
                          <th>Mã / Tên ca</th>
                          <th>Cơ sở</th>
                          <th>Khung giờ</th>
                          <th>Thời lượng slot</th>
                          <th>Trạng thái</th>
                          <th>Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shifts.map((sh) => (
                          <tr key={sh.shiftId}>
                            <td>
                              <strong>{sh.shiftName}</strong>
                              <div className="patient-panel__meta">{sh.shiftCode}</div>
                            </td>
                            <td>
                              <div>{branchMap.get(sh.branchId)?.name ?? sh.branchId}</div>
                              <div className="patient-panel__meta">
                                {branchMap.get(sh.branchId)?.code ?? ''}
                              </div>
                            </td>
                            <td>
                              {sh.startsAtTime.slice(0, 5)} – {sh.endsAtTime.slice(0, 5)}
                            </td>
                            <td>{sh.slotDurationMinutes ?? 20} phút</td>
                            <td>
                              <StatusBadge
                                label={sh.status}
                                tone={sh.status === 'ACTIVE' ? 'success' : 'neutral'}
                              />
                            </td>
                            <td>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  toggleShiftMutation.mutate({
                                    shiftId: sh.shiftId,
                                    status: sh.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                  })
                                }
                              >
                                {sh.status === 'ACTIVE' ? 'Tạm ngưng' : 'Kích hoạt'}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>


                </div>
              ) : null}

              {activeTab === 'leaves' ? (
                <div className="patient-table-wrap">
                  <table className="patient-table">
                    <thead>
                      <tr>
                        <th>Bác sĩ</th>
                        <th>Khoảng nghỉ</th>
                        <th>Lý do</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaves.map((lv) => (
                        <tr key={lv.leaveId}>
                          <td>
                            <strong>{doctorMap.get(lv.doctorId)?.fullName ?? lv.doctorId}</strong>
                          </td>
                          <td>
                            <div>{formatDateTimeVi(lv.startsAt)}</div>
                            <div className="patient-panel__meta">→ {formatDateTimeVi(lv.endsAt)}</div>
                          </td>
                          <td>{lv.reason}</td>
                          <td>
                            <StatusBadge
                              label={lv.status}
                              tone={
                                lv.status === 'APPROVED'
                                  ? 'success'
                                  : lv.status === 'PENDING'
                                    ? 'warning'
                                    : 'danger'
                              }
                            />
                          </td>
                          <td>
                            {lv.status === 'PENDING' ? (
                              <div className="patient-actions-row">
                                <Button
                                  size="sm"
                                  variant="primary"
                                  onClick={() => {
                                    setLeaveReason('Đã bố trí bác sĩ thay thế phù hợp');
                                    setLeaveTarget({ leave: lv, decision: 'APPROVED' });
                                  }}
                                >
                                  Duyệt
                                </Button>
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() => {
                                    setLeaveReason('Thiếu nhân sự ca trực');
                                    setLeaveTarget({ leave: lv, decision: 'REJECTED' });
                                  }}
                                >
                                  Từ chối
                                </Button>
                              </div>
                            ) : (
                              <span className="patient-panel__meta">
                                {lv.status === 'APPROVED' ? 'Đã phê duyệt' : 'Đã từ chối'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {activeTab === 'holidays' ? (
                <div className="patient-stack">
                  <div className="patient-table-wrap">
                    <table className="patient-table">
                      <thead>
                        <tr>
                          <th>Ngày lễ</th>
                          <th>Tên ngày lễ</th>
                          <th>Phạm vi</th>
                          <th>Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {holidays.map((h) => (
                          <tr key={h.holidayId}>
                            <td>
                              <strong>{h.holidayDate}</strong>
                            </td>
                            <td>
                              <div>{h.name}</div>
                              <div className="patient-panel__meta">{h.description ?? '—'}</div>
                            </td>
                            <td>
                              <StatusBadge
                                label={h.branchId ? branchMap.get(h.branchId)?.code ?? h.branchId : 'Toàn hệ thống'}
                                tone="info"
                              />
                            </td>
                            <td>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => deleteHolidayMutation.mutate(h.holidayId)}
                              >
                                Xóa
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="patient-filters">
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="holiday-date-input">
                        Ngày lễ
                      </label>
                      <input
                        id="holiday-date-input"
                        className="ui-input"
                        type="date"
                        value={holidayDate}
                        onChange={(e) => setHolidayDate(e.target.value)}
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="holiday-name-input">
                        Tên ngày lễ
                      </label>
                      <input
                        id="holiday-name-input"
                        className="ui-input"
                        value={holidayName}
                        onChange={(e) => setHolidayName(e.target.value)}
                        placeholder="VD: Quốc khánh 2/9"
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="holiday-desc-input">
                        Ghi chú
                      </label>
                      <input
                        id="holiday-desc-input"
                        className="ui-input"
                        value={holidayDesc}
                        onChange={(e) => setHolidayDesc(e.target.value)}
                        placeholder="Block slot đặt lịch"
                      />
                    </div>
                    <div className="patient-filters__action">
                      <Button
                        variant="primary"
                        loading={createHolidayMutation.isPending}
                        onClick={() => createHolidayMutation.mutate()}
                      >
                        + Thêm ngày lễ
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>
          </div>

          <aside className="patient-stack" aria-label="Thiết lập lịch và xung đột">
            <section className="ui-card patient-panel" aria-label="Xung đột lịch">
              <div className="patient-panel__head">
                <div>
                  <h2 className="patient-panel__title">Nghỉ phép / xung đột</h2>
                  <p className="patient-panel__meta">
                    Danh sách yêu cầu nghỉ và lịch hẹn bị ảnh hưởng
                  </p>
                </div>
                <StatusBadge label="CẦN XỬ LÝ" tone="warning" />
              </div>

              <div className="patient-stack">
                <h3 className="schedule-section-label">YÊU CẦU NGHỈ PHÉP CHỜ DUYỆT</h3>
                {leavesQuery.isPending ? (
                  <Skeleton height="96px" />
                ) : leavesQuery.isError ? (
                  <ErrorState
                    title="Không tải được yêu cầu nghỉ phép"
                    onRetry={() => void leavesQuery.refetch()}
                  />
                ) : pendingLeaves.length === 0 ? (
                  <p className="patient-panel__meta">Không có yêu cầu nghỉ phép chờ duyệt.</p>
                ) : (
                  pendingLeaves.map((lv) => (
                    <article key={lv.leaveId} className="schedule-leave-card">
                      <strong>
                        {doctorMap.get(lv.doctorId)?.fullName ?? lv.doctorId}
                      </strong>
                      <div className="patient-panel__meta">
                        {formatDateVi(ictDateOf(lv.startsAt))} • {formatClockIct(lv.startsAt)}–
                        {formatClockIct(lv.endsAt)}
                      </div>
                      {lv.reason ? (
                        <div className="patient-panel__meta">{lv.reason}</div>
                      ) : null}
                      <div className="patient-actions-row schedule-leave-actions">
                        <Button
                          size="sm"
                          variant="primary"
                          className="schedule-approve-btn"
                          onClick={() => {
                            setLeaveReason('Đã bố trí bác sĩ thay thế phù hợp');
                            setLeaveTarget({ leave: lv, decision: 'APPROVED' });
                          }}
                        >
                          Duyệt
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="schedule-reject-btn"
                          onClick={() => {
                            setLeaveReason('Thiếu nhân sự ca trực');
                            setLeaveTarget({ leave: lv, decision: 'REJECTED' });
                          }}
                        >
                          Từ chối
                        </Button>
                      </div>
                    </article>
                  ))
                )}

                <h3 className="schedule-section-label">APPOINTMENT BỊ ẢNH HƯỞNG</h3>
                <p className="patient-panel__meta">
                  Lịch đã có appointment xác nhận. Không tự động hủy lịch; cần rà soát và xử lý các
                  lịch bị ảnh hưởng.
                </p>
                <Button variant="secondary" onClick={() => setConflictsOpen((v) => !v)}>
                  Xem danh sách ảnh hưởng
                </Button>
                {conflictsOpen ? (
                  <>
                    <Alert tone="warning" title="Slot / lịch hẹn cần rà soát">
                      Khi Publish hoặc Hủy lịch, sự kiện <code>DoctorScheduleChanged</code> sẽ được
                      phát tới Scheduling Service để đánh dấu xung đột — tuyệt đối không tự động hủy
                      các confirmed appointment.
                    </Alert>
                    <AffectedAppointmentsSection
                      branchId={filterBranchId || undefined}
                      doctorId={filterDoctorId || undefined}
                      canManage={user.permissions.includes('appointment.manage')}
                      title="Danh sách lịch hẹn bị ảnh hưởng"
                    />
                  </>
                ) : null}
                <Alert tone="info">
                  Publish lịch nguồn để Scheduling xử lý slot bị ảnh hưởng; không tự động hủy
                  confirmed appointment.
                </Alert>
              </div>
            </section>
          </aside>
        </div>
      </div>

      <Modal
        open={shiftFormOpen}
        onClose={() => setShiftFormOpen(false)}
        className="ui-modal--wide"
        title="Thêm ca làm việc"
      >
                  <div className="patient-filters">
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="shift-branch-select">
                        Cơ sở
                      </label>
                      <select
                        id="shift-branch-select"
                        className="ui-input"
                        value={shiftBranchId || effectiveBranchId}
                        onChange={(e) => setShiftBranchId(e.target.value)}
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.code})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="shift-code-input">
                        Mã ca
                      </label>
                      <input
                        id="shift-code-input"
                        className="ui-input"
                        value={shiftCode}
                        onChange={(e) => setShiftCode(e.target.value)}
                        placeholder="VD: SHIFT_EXTRA"
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="shift-name-input">
                        Tên ca
                      </label>
                      <input
                        id="shift-name-input"
                        className="ui-input"
                        value={shiftName}
                        onChange={(e) => setShiftName(e.target.value)}
                        placeholder="VD: Ca tăng cường"
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="shift-start-input">
                        Bắt đầu
                      </label>
                      <input
                        id="shift-start-input"
                        className="ui-input"
                        value={shiftStart}
                        onChange={(e) => setShiftStart(e.target.value)}
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="shift-end-input">
                        Kết thúc
                      </label>
                      <input
                        id="shift-end-input"
                        className="ui-input"
                        value={shiftEnd}
                        onChange={(e) => setShiftEnd(e.target.value)}
                      />
                    </div>
                    <div className="ui-field">
                      <label className="ui-field__label" htmlFor="shift-duration-input">
                        Slot (phút)
                      </label>
                      <input
                        id="shift-duration-input"
                        className="ui-input"
                        type="number"
                        value={shiftDuration}
                        onChange={(e) => setShiftDuration(e.target.value)}
                      />
                    </div>
                    <div className="patient-filters__action">
                      <Button
                        variant="primary"
                        loading={createShiftMutation.isPending}
                        onClick={() => createShiftMutation.mutate()}
                      >
                        + Thêm ca làm việc
                      </Button>
                    </div>
                  </div>
      </Modal>

      <Modal
        open={scheduleFormOpen}
        onClose={() => setScheduleFormOpen(false)}
        className="ui-modal--wide"
        title="Biểu mẫu ca / lịch"
      >
        {scheduleFormError ? <Alert tone="danger">{scheduleFormError}</Alert> : null}
            <section className="ui-card patient-panel">
              <div className="patient-panel__head">
                <div>
                  <h2 className="patient-panel__title">Biểu mẫu ca / lịch</h2>
                  <p className="patient-panel__meta">Chọn shift • startsAt • endsAt • room • specialty</p>
                  {selectedSchedule ? (
                    <p className="patient-panel__meta">
                      Đang chọn ca {formatDateTimeVi(selectedSchedule.startsAt)} ({selectedSchedule.status})
                    </p>
                  ) : null}
                </div>
                <span className="schedule-form-chip">
                  {weekdayVi(schedDate)} •{' '}
                  {(effectiveShift?.shiftName ?? '').replace(/^Ca\s+/i, '') || 'Ca'}
                </span>
              </div>

              <div className="patient-stack">
                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="sched-doctor-select">
                    Bác sĩ
                  </label>
                  <select
                    id="sched-doctor-select"
                    className="ui-input"
                    value={effectiveDocId}
                    onChange={(e) => {
                      setSchedDoctorId(e.target.value);
                      setSelectedScheduleId(null);
                    }}
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fullName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="sched-branch-select">
                    Cơ sở
                  </label>
                  <select
                    id="sched-branch-select"
                    className="ui-input"
                    value={effectiveBranchId}
                    onChange={(e) => {
                      setSchedBranchId(e.target.value);
                      setSchedRoomId('');
                      setSelectedScheduleId(null);
                    }}
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="sched-shift-select">
                    Ca làm việc
                  </label>
                  <select
                    id="sched-shift-select"
                    className="ui-input"
                    value={schedShiftId === '__none__' ? '__none__' : (effectiveShift?.shiftId ?? '')}
                    onChange={(e) => {
                      setSchedShiftId(e.target.value);
                      const nextShift = shifts.find((s) => s.shiftId === e.target.value);
                      if (nextShift) {
                        setSchedStartTime(nextShift.startsAtTime.slice(0, 5));
                        setSchedEndTime(nextShift.endsAtTime.slice(0, 5));
                      }
                    }}
                  >
                    <option value="__none__">Không gắn ca</option>
                    {formShifts.map((s) => (
                      <option key={s.shiftId} value={s.shiftId}>
                        {s.shiftName} ({s.startsAtTime.slice(0, 5)}–{s.endsAtTime.slice(0, 5)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="schedule-form-grid">
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="sched-starts-at">
                      startsAt
                    </label>
                    <input
                      id="sched-starts-at"
                      className="ui-input"
                      type="time"
                      value={schedStartTime}
                      onChange={(e) => setSchedStartTime(e.target.value)}
                    />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="sched-ends-at">
                      endsAt
                    </label>
                    <input
                      id="sched-ends-at"
                      className="ui-input"
                      type="time"
                      value={schedEndTime}
                      onChange={(e) => setSchedEndTime(e.target.value)}
                    />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="sched-room-select">
                      Phòng (room)
                    </label>
                    <select
                      id="sched-room-select"
                      className="ui-input"
                      value={schedRoomId}
                      onChange={(e) => setSchedRoomId(e.target.value)}
                    >
                      <option value="">Không chọn phòng</option>
                      {rooms.map((r) => (
                        <option key={r.roomId} value={r.roomId}>
                          {r.roomCode}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label" htmlFor="sched-specialty-select">
                      Chuyên khoa (specialty)
                    </label>
                    <select
                      id="sched-specialty-select"
                      className="ui-input"
                      value={effectiveSpecialtyId}
                      onChange={(e) => setSchedSpecialtyId(e.target.value)}
                    >
                      {specialties.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="sched-date-input">
                    Ngày hiệu lực
                  </label>
                  <input
                    id="sched-date-input"
                    className="ui-input"
                    type="date"
                    value={schedDate}
                    onChange={(e) => setSchedDate(e.target.value)}
                  />
                </div>

                <div className="ui-field">
                  <label className="ui-field__label" htmlFor="sched-reason-input">
                    Lý do *
                  </label>
                  <input
                    id="sched-reason-input"
                    className="ui-input"
                    value={schedReason}
                    onChange={(e) => setSchedReason(e.target.value)}
                    placeholder="Nhập lý do tạo/cập nhật/hủy lịch nguồn..."
                  />
                  <p className="patient-panel__meta">Bắt buộc khi hủy lịch (tối thiểu 3 ký tự).</p>
                </div>

                <div className="patient-actions-row">
                  <Button
                    variant="secondary"
                    loading={createScheduleMutation.isPending}
                    onClick={() => createScheduleMutation.mutate(false)}
                  >
                    Lưu nháp
                  </Button>
                  <Button
                    variant="primary"
                    loading={createScheduleMutation.isPending || publishScheduleMutation.isPending}
                    onClick={() => {
                      if (selectedSchedule?.status === 'DRAFT') {
                        publishScheduleMutation.mutate(selectedSchedule);
                      } else {
                        createScheduleMutation.mutate(true);
                      }
                    }}
                  >
                    Publish
                  </Button>
                  <Button
                    variant="outline"
                    className="schedule-cancel-btn"
                    disabled={
                      !selectedSchedule ||
                      selectedSchedule.status === 'CANCELLED' ||
                      schedReason.trim().length < 3
                    }
                    onClick={() => {
                      if (!selectedSchedule) return;
                      setCancelReason(schedReason.trim());
                      setCancelTarget(selectedSchedule);
                    }}
                  >
                    Hủy lịch
                  </Button>
                </div>
              </div>
            </section>
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="Xác nhận hủy lịch nguồn"
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>
              Đóng
            </Button>
            <Button
              variant="danger"
              loading={cancelScheduleMutation.isPending}
              onClick={() => cancelScheduleMutation.mutate()}
            >
              Xác nhận hủy lịch
            </Button>
          </div>
        }
      >
        <div className="patient-stack">
          <Alert tone="warning">
            Hủy lịch nguồn sẽ KHÔNG tự động hủy các confirmed appointment đã đặt.
          </Alert>
          {cancelError ? <Alert tone="danger">{cancelError}</Alert> : null}
          <div className="ui-field">
            <span className="ui-field__label">Lý do hủy lịch</span>
            <p className="schedule-cancel-reason-view">{cancelReason}</p>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(leaveTarget)}
        onClose={() => setLeaveTarget(null)}
        title={
          leaveTarget?.decision === 'APPROVED'
            ? 'Phê duyệt đơn nghỉ phép'
            : 'Từ chối đơn nghỉ phép'
        }
        footer={
          <div className="patient-actions-row">
            <Button variant="secondary" onClick={() => setLeaveTarget(null)}>
              Hủy
            </Button>
            <Button
              variant={leaveTarget?.decision === 'APPROVED' ? 'primary' : 'danger'}
              loading={decideLeaveMutation.isPending}
              onClick={() => decideLeaveMutation.mutate()}
            >
              Xác nhận quyết định
            </Button>
          </div>
        }
      >
        <div className="patient-stack">
          {leaveError ? <Alert tone="danger">{leaveError}</Alert> : null}
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="leave-decision-reason">
              Lý do quyết định
            </label>
            <input
              id="leave-decision-reason"
              className="ui-input"
              value={leaveReason}
              onChange={(e) => setLeaveReason(e.target.value)}
            />
          </div>
        </div>
      </Modal>
    </StaffShell>
  );
}
