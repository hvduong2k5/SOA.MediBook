import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import { providerApi } from '@/api/endpoints/provider';
import { ApiError } from '@/api/errors';
import type { DoctorLeave, DoctorSchedule } from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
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
import { ictDateTimeUtc, ictToday } from '@/lib/clinicTime';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

type ScheduleTab = 'schedules' | 'shifts' | 'leaves' | 'holidays';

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
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<DoctorSchedule | null>(null);
  const [cancelReason, setCancelReason] = useState('Điều chỉnh lịch phân công phòng khám');

  // Work shift form
  const [shiftCode, setShiftCode] = useState('');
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
  const effectiveShift =
    shifts.find((s) => s.shiftId === schedShiftId) ??
    shifts.find((s) => s.branchId === effectiveBranchId) ??
    shifts[0];

  const createScheduleMutation = useMutation({
    mutationFn: async (publishImmediately: boolean) => {
      if (!effectiveDocId || !effectiveBranchId || !effectiveShift) {
        throw new Error('Vui lòng chọn bác sĩ, cơ sở và ca làm việc.');
      }
      const doc = doctorMap.get(effectiveDocId);
      const startHm = effectiveShift.startsAtTime.slice(0, 5);
      const endHm = effectiveShift.endsAtTime.slice(0, 5);
      const created = await providerApi.createSchedule(
        {
          doctorId: effectiveDocId,
          branchId: effectiveBranchId,
          specialtyId: doc?.specialtyIds[0] ?? '30000000-0000-4000-8000-000000000001',
          shiftId: effectiveShift.shiftId,
          startsAt: ictDateTimeUtc(schedDate, startHm),
          endsAt: ictDateTimeUtc(schedDate, endHm),
        },
        generateUuid(),
      );
      if (publishImmediately) {
        await providerApi.publishSchedule(created.data.scheduleId, created.data.scheduleVersion);
      }
      return { publishImmediately };
    },
    onSuccess: async (res) => {
      setFeedback({
        tone: 'success',
        text: res.publishImmediately
          ? 'Đã tạo và Publish lịch bác sĩ (phát sự kiện DoctorScheduleChanged tới Scheduling).'
          : 'Đã lưu bản nháp lịch bác sĩ.',
      });
      await invalidateAll();
    },
    onError: (err) => {
      setFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Không thể lưu lịch bác sĩ.',
      });
    },
  });

  const publishScheduleMutation = useMutation({
    mutationFn: (schedule: DoctorSchedule) => providerApi.publishSchedule(schedule.scheduleId, schedule.scheduleVersion),
    onSuccess: async () => {
      setFeedback({
        tone: 'success',
        text: 'Đã Publish lịch và phát sự kiện DoctorScheduleChanged tới Scheduling.',
      });
      await invalidateAll();
    },
    onError: async (err) => {
      setFeedback({ tone: 'danger', text: err instanceof ApiError &&
        (err.code === 'STALE_RESOURCE_VERSION' || err.code === 'RESOURCE_VERSION_REQUIRED')
        ? 'Lịch đã thay đổi. Kiểm tra danh sách mới trước khi phát hành lại.'
        : err instanceof Error ? err.message : 'Không thể phát hành lịch.' });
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
      setFeedback({ tone: 'danger', text: err instanceof ApiError &&
        (err.code === 'STALE_RESOURCE_VERSION' || err.code === 'RESOURCE_VERSION_REQUIRED')
        ? 'Lịch đã thay đổi. Đóng hộp thoại rồi chọn lại lịch từ danh sách mới.'
        : err instanceof Error ? err.message : 'Không thể hủy lịch.' });
      await invalidateAll();
    },
  });

  const createShiftMutation = useMutation({
    mutationFn: async () => {
      if (!shiftCode.trim() || !shiftName.trim() || !effectiveBranchId) {
        throw new Error('Vui lòng nhập mã ca, tên ca và chọn cơ sở.');
      }
      return providerApi.createWorkShift(
        {
          branchId: effectiveBranchId,
          shiftCode: shiftCode.trim(),
          shiftName: shiftName.trim(),
          startsAtTime: shiftStart,
          endsAtTime: shiftEnd,
          slotDurationMinutes: Number(shiftDuration) || 20,
        },
        generateUuid(),
      );
    },
    onSuccess: async () => {
      setShiftCode('');
      setShiftName('');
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
      setFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Không thể xử lý đơn nghỉ phép.',
      });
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
            { label: 'Quản lý ca, lịch và ngày lễ' },
          ]}
          title="Quản lý ca, lịch, nghỉ và ngày lễ"
          subtitle="Publish lịch nguồn để Scheduling & Queue xử lý các slot bị ảnh hưởng (không tự động hủy confirmed appointment)."
        />

        {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}

        <div className="doctor-workspace-grid">
          <div className="patient-stack">
            <section className="ui-card patient-panel" aria-label="Lịch nguồn">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Lịch nguồn</h2>
                <div className="patient-actions-row">
                  <select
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
                  <select
                    aria-label="Lọc theo cơ sở"
                    className="ui-input"
                    value={filterBranchId}
                    onChange={(e) => setFilterBranchId(e.target.value)}
                  >
                    <option value="">Tất cả cơ sở</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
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
                schedulesQuery.isPending ? (
                  <Skeleton height="220px" />
                ) : schedulesQuery.isError ? (
                  <ErrorState
                    title="Không tải được lịch bác sĩ"
                    onRetry={() => void schedulesQuery.refetch()}
                  />
                ) : schedules.length === 0 ? (
                  <EmptyState title="Chưa có lịch phù hợp" description="Thử chọn bộ lọc khác hoặc tạo lịch mới." />
                ) : (
                  <div className="patient-table-wrap">
                    <table className="patient-table">
                      <thead>
                        <tr>
                          <th>Bác sĩ</th>
                          <th>Thời gian</th>
                          <th>Cơ sở</th>
                          <th>Trạng thái</th>
                          <th>Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {schedules.slice(0, 15).map((s) => (
                          <tr key={s.scheduleId}>
                            <td>
                              <strong>{doctorMap.get(s.doctorId)?.fullName ?? s.doctorId}</strong>
                            </td>
                            <td>
                              <div>{formatDateTimeVi(s.startsAt)}</div>
                              <div className="patient-panel__meta">→ {formatDateTimeVi(s.endsAt)}</div>
                            </td>
                            <td>{branchMap.get(s.branchId)?.code ?? s.branchId}</td>
                            <td>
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
                            </td>
                            <td>
                              <div className="patient-actions-row">
                                {s.status === 'DRAFT' ? (
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    onClick={() => publishScheduleMutation.mutate(s)}
                                  >
                                    Publish
                                  </Button>
                                ) : null}
                                {s.status !== 'CANCELLED' ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setCancelTarget(s)}
                                  >
                                    Hủy lịch
                                  </Button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}

              {activeTab === 'shifts' ? (
                <div className="patient-stack">
                  <div className="patient-table-wrap">
                    <table className="patient-table">
                      <thead>
                        <tr>
                          <th>Mã / Tên ca</th>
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

                  <div className="patient-filters">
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
            <section className="ui-card patient-panel">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Chỉnh lịch / ca</h2>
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
                    onChange={(e) => setSchedDoctorId(e.target.value)}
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
                    onChange={(e) => setSchedBranchId(e.target.value)}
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
                    value={effectiveShift?.shiftId ?? ''}
                    onChange={(e) => setSchedShiftId(e.target.value)}
                  >
                    {shifts.map((s) => (
                      <option key={s.shiftId} value={s.shiftId}>
                        {s.shiftName} ({s.startsAtTime.slice(0, 5)}–{s.endsAtTime.slice(0, 5)})
                      </option>
                    ))}
                  </select>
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
                    loading={createScheduleMutation.isPending}
                    onClick={() => createScheduleMutation.mutate(true)}
                  >
                    Publish
                  </Button>
                </div>
              </div>
            </section>

            <section className="ui-card patient-panel" aria-label="Xung đột lịch">
              <div className="patient-panel__head">
                <h2 className="patient-panel__title">Xung đột lịch</h2>
                <StatusBadge label="CẦN XỬ LÝ" tone="warning" />
              </div>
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
              <p className="patient-panel__meta">
                DoctorScheduleChanged phát sự kiện nội bộ; không tự động hủy confirmed appointment.
              </p>
            </section>
          </aside>
        </div>
      </div>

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
          {feedback?.tone === 'danger' && <Alert tone="danger">{feedback.text}</Alert>}
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="cancel-schedule-reason">
              Lý do hủy lịch
            </label>
            <input
              id="cancel-schedule-reason"
              className="ui-input"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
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
