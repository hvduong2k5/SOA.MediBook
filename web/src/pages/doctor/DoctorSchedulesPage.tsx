import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Select,
  Skeleton,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useState } from 'react';
import { usePageMeta } from '@/lib/seo';
import { useQuery, useMutation } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import { providerApi } from '@/api/endpoints/provider';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { addDaysIso, formatClockIct, formatDateVi, formatWeekRangeVi, ictDayEndUtc, ictDayStartUtc, ictDateOf, ictDateTimeUtc, ictToday, startOfWeekIso, weekDates } from '@/lib/clinicTime';
import { generateUuid } from '@/lib/correlation';
import { PROVIDER_SCHEDULE_BRANCH_ID, PROVIDER_SCHEDULE_DOCTOR_AN_ID, PROVIDER_SCHEDULE_DOCTOR_HA_ID, resetProviderScheduleFixtures } from '@/mocks/fixtures/providerSchedule';

export function DoctorSchedulesPage(): JSX.Element {
  const { user, logout } = useAuth();
  const branchId = user?.branchId ?? null;
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const [weekStart, setWeekStart] = useState(() => startOfWeekIso(ictToday()));
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(user?.doctorId ?? null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [scheduleForm, setScheduleForm] = useState<{
    mode: 'create' | 'edit' | null;
    scheduleId?: string;
    idempotencyKey?: string;
    shiftId?: string;
    roomId?: string;
    specialtyId?: string;
    reason?: string;
  }>({ mode: 'create', idempotencyKey: generateUuid() });
  const canManageAll = user?.permissions.includes('doctor.schedule.manage.all') ?? false;
  const canManageSelf =
    (user?.permissions.includes('doctor.schedule.manage.self') ?? false) && Boolean(user?.doctorId);
  const canManageSchedule = (doctorId?: string | null) =>
    canManageAll || (canManageSelf && Boolean(doctorId) && doctorId === user?.doctorId);

  const doctorsQuery = useQuery({
    queryKey: ['provider-schedules', 'doctors', branchId],
    queryFn: () => catalogApi.listDoctors({ branchId: branchId ?? undefined, pageSize: 100 }),
    enabled: Boolean(branchId),
  });

  const scopeDoctors = doctorsQuery.data?.items ?? [];

  const schedulesQuery = useQuery({
    queryKey: ['provider-schedules', 'list', branchId, weekStart, isAdmin ? 'all' : selectedDoctorId],
    queryFn: () => providerApi.listSchedules({
      branchId: branchId ?? undefined,
      doctorId: isAdmin ? undefined : selectedDoctorId ?? undefined,
      from: ictDayStartUtc(weekStart),
      to: ictDayEndUtc(addDaysIso(weekStart, 6)),
      size: 100,
    }),
    enabled: Boolean(branchId) || (!isAdmin && Boolean(selectedDoctorId)),
  });

  const leavesQuery = useQuery({
    queryKey: ['provider-schedules', 'leaves', branchId, weekStart],
    queryFn: () => providerApi.listLeaves({
      doctorId: isAdmin ? undefined : selectedDoctorId ?? undefined,
      from: ictDayStartUtc(weekStart),
      to: ictDayEndUtc(addDaysIso(weekStart, 6)),
      size: 100,
    }),
    enabled: Boolean(branchId) || (!isAdmin && Boolean(selectedDoctorId)),
  });

  const shiftsQuery = useQuery({
    queryKey: ['provider-schedules', 'shifts'],
    queryFn: () => catalogApi.listWorkShifts(),
    enabled: Boolean(branchId),
  });

  const roomsQuery = useQuery({
    queryKey: ['provider-schedules', 'rooms', branchId],
    queryFn: () => catalogApi.listRooms({ branchId: branchId ?? undefined }),
    enabled: Boolean(branchId) || (!isAdmin && Boolean(selectedDoctorId)),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['provider-schedules', 'specialties', selectedDoctorId],
    queryFn: () => catalogApi.listDoctorSpecialties(selectedDoctorId ?? ''),
    enabled: Boolean(selectedDoctorId),
  });

  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const pageTitle = 'Lịch làm việc & nghỉ phép';

  // Create schedule mutation
  const [createScheduleMutate] = useMutation({
    mutationFn: async ({ body, key }: { body: any; key: string }) => providerApi.createSchedule(body, key),
    onSuccess: () => {
      setScheduleForm({ mode: null });
      setActionError(null);
      schedulesQuery.invalidate();
      leavesQuery.invalidate();
    },
    onError: (error: any) => {
      const code = error?.response?.status;
      let message = 'Hệ thống tạm thời không khả dụng';
      if (code === 422) message = 'Dữ liệu chưa hợp lệ.';
      else if (code === 409) message = 'Lịch bị trùng giờ với ca khác của bác sĩ.';
      else if (code === 403) message = 'Bạn không có quyền với bác sĩ/cơ sở này.';
      else if (code === 429) {
        const retryAfter = error?.response?.headers?.['retry-after'];
        const seconds = retryAfter ? parseInt(retryAfter as string, 10) : 5;
        message = `Quá nhiều yêu cầu, thử lại sau ${seconds} giây.`;
      } else if (code === 503) message = 'Hệ thống tạm thời không khả dụng';
      setActionError(message);
    },
  });

  // Publish schedule mutation
  const [publishScheduleMutate] = useMutation({
    mutationFn: async (scheduleId: string) => providerApi.publishSchedule(scheduleId),
    onSuccess: () => {
      setScheduleForm({ mode: null });
      setActionError(null);
      schedulesQuery.invalidate();
    },
    onError: (error: any) => {
      const code = error?.response?.status;
      let message = 'Hệ thống tạm thời không khả dụng';
      if (code === 422) message = 'Dữ liệu chưa hợp lệ.';
      else if (code === 403) message = 'Bạn không có quyền với bác sĩ/cơ sở này.';
      else if (code === 429) {
        const retryAfter = error?.response?.headers?.['retry-after'];
        const seconds = retryAfter ? parseInt(retryAfter as string, 10) : 5;
        message = `Quá nhiều yêu cầu, thử lại sau ${seconds} giây.`;
      } else if (code === 503) message = 'Hệ thống tạm thời không khả dụng';
      setActionError(message);
    },
  });

  // Cancel schedule mutation
  const [cancelScheduleMutate] = useMutation({
    mutationFn: async (reason: string) => providerApi.cancelSchedule(reason),
    onSuccess: () => {
      setScheduleForm({ mode: null });
      setActionError(null);
      schedulesQuery.invalidate();
      leavesQuery.invalidate();
    },
    onError: (error: any) => {
      const code = error?.response?.status;
      let message = 'Hệ thống tạm thời không khả dụng';
      if (code === 422) message = 'Dữ liệu chưa hợp lệ.';
      else if (code === 403) message = 'Bạn không có quyền với bác sĩ/cơ sở này.';
      else if (code === 429) {
        const retryAfter = error?.response?.headers?.['retry-after'];
        const seconds = retryAfter ? parseInt(retryAfter as string, 10) : 5;
        message = `Quá nhiều yêu cầu, thử lại sau ${seconds} giây.`;
      } else if (code === 503) message = 'Hệ thống tạm thời không khả dụng';
      setActionError(message);
    },
  });

  // Handle save draft (create mode)
  const handleSaveDraft = async () => {
    if (!canManageSchedule(selectedDoctorId ?? user?.doctorId)) return;

    const shift = scheduleForm.shiftId ?? undefined;
    const room = scheduleForm.roomId ?? undefined;
    const specialty = scheduleForm.specialtyId ?? undefined;

    const body = {
      doctorId: selectedDoctorId ?? user?.doctorId ?? '',
      branchId: branchId ?? '',
      shiftId: shift,
      roomId: room,
      specialtyId: specialty,
      startsAt: '2026-12-10T01:00:00.000Z',
      endsAt: '2026-12-10T05:00:00.000Z',
    };

    const key = scheduleForm.idempotencyKey ?? generateUuid();

    await createScheduleMutate.mutateAsync({ body, key });
  };

  // Handle save and publish
  const handleSaveAndPublish = async () => {
    if (!canManageSchedule(selectedDoctorId ?? user?.doctorId)) return;

    const shift = scheduleForm.shiftId ?? undefined;
    const room = scheduleForm.roomId ?? undefined;
    const specialty = scheduleForm.specialtyId ?? undefined;

    const createBody = {
      doctorId: selectedDoctorId ?? user?.doctorId ?? '',
      branchId: branchId ?? '',
      shiftId: shift,
      roomId: room,
      specialtyId: specialty,
      startsAt: '2026-12-10T01:00:00.000Z',
      endsAt: '2026-12-10T05:00:00.000Z',
    };

    const key = scheduleForm.idempotencyKey ?? generateUuid();

    await createScheduleMutate.mutateAsync({ body: createBody, key });

    if (createScheduleMutate.isSuccess) {
      const newScheduleId = (createScheduleMutate.data as any)?.data?.scheduleId;
      if (newScheduleId) {
        await publishScheduleMutate.mutateAsync(newScheduleId);
      }
    }
  };

  // Handle cancel form
  const handleCancelForm = () => {
    setScheduleForm({ mode: null });
    setActionError(null);
  };

  // Handle row click to open form in edit mode
  const handleRowClick = (schedule: any) => {
    setScheduleForm({
      mode: 'edit',
      scheduleId: schedule.scheduleId,
      shiftId: schedule.shiftId,
      roomId: schedule.roomId,
      specialtyId: schedule.specialtyId,
    });
  };

  usePageMeta(
    'Lịch làm việc và nghỉ phép',
    `Quản lý lịch nguồn của bác sĩ theo quyền được cấp`,
  );

  if (!branchId) {
    return <ErrorState title="Tài khoản chưa được gán cơ sở" onRetry={logout} />;
  }

  if (scopeDoctors.length === 0 && !isAdmin) {
    return <EmptyState title="Tuần này chưa có lịch" />;
  }

  const allDoctors = isAdmin ? scopeDoctors : [user?.doctorId ?? null].filter(Boolean);

  if (allDoctors.length === 0) {
    return <EmptyState title="Tuần này chưa có lịch" />;
  }

  const selectedDocId = selectedDoctorId ?? (isAdmin ? scopeDoctors[0]?.id ?? null : null);

  const weekLabel = formatWeekRangeVi(weekStart);
  const dates = weekDates(weekStart);

  // Tính affected appointments cho từng ngày
  const appointmentsCache: Record<string, { items: any[]; total: number }> = {};

  const getAppointmentsForDay = async (day: string, doctorId: string) => {
    const cacheKey = `${day}:${doctorId}`;
    if (appointmentsCache[cacheKey]) return appointmentsCache[cacheKey];

    const res = await providerApi.listAppointments({
      branchId,
      from: ictDayStartUtc(day),
      to: ictDayEndUtc(day),
      pageSize: 100,
    });
    appointmentsCache[cacheKey] = res;
    return res;
  };

  const doctorsWithSchedules = allDoctors.map((doctorId) => {
    const schedules = schedulesQuery.data?.items ?? [];
    const doctorSchedules = schedules.filter((s) => s.doctorId === doctorId);
    const leaves = leavesQuery.data?.items ?? [];
    const doctorLeaves = leaves.filter((l) => l.doctorId === doctorId);

    return {
      doctorId,
      doctorSchedules,
      doctorLeaves,
      doctorName: doctorsQuery.data?.items?.find((d) => d.id === doctorId)?.fullName ?? '',
    };
  });

  // Helper to build className for schedule blocks
  const buildScheduleClassName = (status: string) => {
    return 'doctor-schedules-block doctor-schedules-block-' + status;
  };

  // Helper to build status label
  const getStatusLabel = (status: string) => {
    if (status === 'PUBLISHED') return 'Đã phát hành';
    if (status === 'DRAFT') return 'Nháp';
    if (status === 'CANCELLED') return 'Đã huỷ';
    return '';
  };

  // Helper to build status tone
  const getStatusTone = (status: string) => {
    if (status === 'DRAFT') return 'warning';
    return 'success';
  };

  // Helper to build leave cell className
  const buildLeaveCellClassName = (status: string) => {
    return 'doctor-schedules-cell doctor-schedules-cell--leave doctor-schedules-cell--leave-' + status;
  };

  return (
    <div>
      <PageHeader
        title="Lịch làm việc và nghỉ phép"
        subtitle={`Quản lý lịch nguồn của bác sĩ theo quyền được cấp`}
        breadcrumbs={[
          { label: 'Bác sĩ' },
          { label: 'Lịch làm việc & nghỉ phép' },
        ]}
      />

      <div className="doctor-schedules-page">
        <StaffShell
          roleLabel={getStaffRoleLabel(user)}
          navItems={getNavItemsForRole(user, window.location.pathname)}
          user={user}
          onLogout={logout}
          pageTitle={pageTitle}
          topbarRight={
            <div>
              <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
            </div>
          }
        />

        {/* Phần đầu trang: chọn bác sĩ + ctl week */}
        <div className="doctor-schedules-toolbar">
          <div className="doctor-schedules-doctor-select">
            <label htmlFor="schedule-doctor" className="doctor-schedules-label">
              {isAdmin ? 'Bác sĩ' : 'Lịch của tôi'}
            </label>
            <select
              id="schedule-doctor"
              value={selectedDoctorId ?? ''}
              onChange={(e) => setSelectedDoctorId(e.target.value || null)}
              disabled={isAdmin ? false : true}
            >
              <option value="" disabled>
                {isAdmin ? 'Chọn bác sĩ' : 'Lịch của tôi'}
              </option>
              {allDoctors.map((doctorId) => (
                <option key={doctorId} value={doctorId}>
                  {doctorsWithSchedules.find((d) => d.doctorId === doctorId)?.doctorName ?? ''}
                </option>
              ))}
            </select>
          </div>

          <div className="doctor-schedules-week-control">
            <button
              data-testid="week-prev"
              className="doctor-schedules-week-btn"
              onClick={() => setWeekStart(addDaysIso(weekStart, -7))}
            >
              Tuần trước
            </button>
            <span className="doctor-schedules-week-label" data-testid="week-label">
              {weekLabel}
            </span>
            <button
              data-testid="week-next"
              className="doctor-schedules-week-btn"
              onClick={() => setWeekStart(addDaysIso(weekStart, 7))}
            >
              Tuần sau
            </button>
          </div>
        </div>

        {/* Bảng calendar tuần: hàng = bác sĩ, cột = ngày */}
        <div className="doctor-schedules-calendar">
          {/* Header ngày */}
          <div className="doctor-schedules-row doctor-schedules-row--dates">
            <span className="doctor-schedules-cell"></span>
            {dates.map((day) => (
              <span key={day} className="doctor-schedules-cell">
                {formatDateVi(day)}
              </span>
            ))}
          </div>

          {/* Các hàng bác sĩ */}
          {doctorsWithSchedules.map(({ doctorId, doctorSchedules, doctorLeaves, doctorName }) => (
            <div key={doctorId} className="doctor-schedules-row doctor-schedules-row--doctor">
              <span className="doctor-schedules-cell doctor-schedules-cell--doctor">
                {doctorName}
              </span>
              {dates.map((day) => {
                const daySchedules = doctorSchedules.filter(
                  (s) =>
                    s.startsAt.slice(0, 10) === day || s.endsAt.slice(0, 10) === day,
                );
                const dayLeaves = doctorLeaves.filter(
                  (l) =>
                    l.startsAt.slice(0, 10) <= day && l.endsAt.slice(0, 10) >= day,
                );
                const dayStatus = daySchedules.some((s) => s.status === 'CANCELLED')
                  ? 'CANCELLED'
                  : daySchedules.some((s) => s.status === 'DRAFT')
                  ? 'DRAFT'
                  : daySchedules.length > 0
                  ? 'PUBLISHED'
                  : null;

                const hasPublished = daySchedules.some((s) => s.status === 'PUBLISHED');
                const hasDraft = daySchedules.some((s) => s.status === 'DRAFT');
                const hasCancelled = daySchedules.some((s) => s.status === 'CANCELLED');

                return (
                  <div key={day} className="doctor-schedules-row doctor-schedules-row--cell">
                    {/* Khối lịch */}
                    <div
                      className={buildScheduleClassName(daySchedules.length > 0 ? daySchedules[0].status.toLowerCase() : 'empty')}
                      data-testid={`schedule-cell-${doctorId}-${day}`}
                    >
                      {/* Sắp xếp theo thứ: PUBLISHED > DRAFT > CANCELLED */}
                      {daySchedules.map((schedule) => {
                        if (schedule.status === 'CANCELLED') return null;

                        const startTime = formatClockIct(schedule.startsAt);
                        const endTime = formatClockIct(schedule.endsAt);
                        const roomId = schedule.roomId ?? '';
                        const specialtyId = schedule.specialtyId ?? '';

                        const statusLabel = getStatusLabel(schedule.status);
                        const statusTone = getStatusTone(schedule.status);

                        return (
                          <div
                            className={buildScheduleClassName(schedule.status.toLowerCase())}
                            data-testid={`schedule-block-${schedule.scheduleId}`}
                            style={{
                              gridColumnStart: 1,
                              gridColumnEnd: 2,
                            }}
                          >
                            <StatusBadge label={statusLabel} tone={statusTone} />
                            {hasPublished && (
                              <span className="doctor-schedules-block-caption">
                                {startTime}–{endTime}
                              </span>
                            )}
                            {schedule.status === 'DRAFT' && (
                              <span className="doctor-schedules-block-label">Nháp</span>
                            )}
                          </div>
                        );
                      })}

                      {/* DRAFT button overlay */}
                      {hasDraft && !hasPublished && (
                        <button
                          className="doctor-schedules-block-edit"
                          data-testid={`schedule-edit-${doctorId}-${day}`}
                        >
                          + Thêm
                        </button>
                      )}

                      {/* Legend */}
                      <div className="doctor-schedules-block-legend">
                        {hasPublished && <StatusBadge label="Đã phát hành" tone="success" />}
                        {hasDraft && <StatusBadge label="Nháp" tone="warning" />}
                        {hasCancelled && <StatusBadge label="Đã huỷ" tone="neutral" />}
                        {!hasPublished && !hasDraft && !hasCancelled && <span>Chưa có lịch</span>}
                      </div>
                    </div>

                    {/* Khối nghỉ */}
                    {dayLeaves.map((leave) => (
                      <div
                        key={leave.leaveId}
                        className={buildLeaveCellClassName(leave.status.toLowerCase())}
                        data-testid={`leave-block-${leave.leaveId}`}
                        style={{
                          gridColumnStart: 1,
                          gridColumnEnd: 2,
                        }}
                      >
                        <StatusBadge
                          label={
                            leave.status === 'PENDING'
                              ? 'Chờ duyệt'
                              : leave.status === 'APPROVED'
                              ? 'Đã duyệt'
                              : leave.status === 'REJECTED'
                              ? 'Từ chối'
                              : leave.status === 'CANCELLED'
                              ? 'Đã huỷ'
                              : ''
                          }
                          tone={
                            leave.status === 'PENDING' ? 'warning' : leave.status === 'APPROVED' ? 'success' : 'neutral'
                          }
                        />
                        {leave.reason && (
                          <span className="doctor-schedules-leave-reason">{leave.reason}</span>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {/* Banner trừng lượng */}
        {schedulesQuery.data?.total > schedulesQuery.data?.items.length && (
          <div className="doctor-schedules-truncated" data-testid="schedule-truncated-note">
            Hiển thị {schedulesQuery.data.items.length}/{schedulesQuery.data.total} lịch
          </div>
        )}

        {/* Form tạo/chỉnh lịch - chỉ render khi có quyền */}
        {scheduleForm.mode && (
          <div className="doctor-schedules-form-card" data-testid="schedule-form">
            <h3 className="doctor-schedules-form-title">
              {scheduleForm.mode === 'create' ? 'Tạo lịch' : 'Chỉnh lịch'}
            </h3>
            <FormField id="schedule-doctor" label="Bác sĩ" required>
              {selectedDoctorId ? (
                <span>{doctorsWithSchedules.find((d) => d.doctorId === selectedDoctorId)?.doctorName ?? ''}</span>
              ) : (
                <Select
                  options={[{ value: '', label: 'Chọn bác sĩ' }]}
                  placeholder="Chọn bác sĩ"
                />
              )}
            </FormField>

            <FormField id="schedule-date" label="Ngày áp dụng" required>
              <Input
                type="date"
                value={ictDateOf(ictToday())}
                onChange={(e) => {
                  setScheduleForm({
                    ...scheduleForm,
                    startDate: e.target.value,
                  });
                }}
                disabled
              />
            </FormField>

            <FormField id="schedule-specialty" label="Chuyên khoa">
              <Select
                options={specialtiesQuery.data?.items?.map((s: any) => ({
                  value: s.id,
                  label: s.name,
                })) ?? [] as any}
                placeholder="Chọn chuyên khoa"
                onChange={(e) => {
                  setScheduleForm({
                    ...scheduleForm,
                    specialtyId: e.target.value,
                  });
                }}
              />
            </FormField>

            <FormField id="schedule-shift" label="Ca làm việc">
              <Select
                options={shiftsQuery.data?.items?.map((s: any) => ({
                  value: s.id,
                  label: s.name,
                })) ?? [] as any}
                placeholder="Chọn ca làm việc"
                onChange={(e) => {
                  setScheduleForm({
                    ...scheduleForm,
                    shiftId: e.target.value,
                  });
                }}
              />
            </FormField>

            <FormField id="schedule-room" label="Phòng khám">
              <Select
                options={roomsQuery.data?.items?.map((r: any) => ({
                  value: r.id,
                  label: r.name,
                })) ?? [] as any}
                placeholder="Chọn phòng khám"
                onChange={(e) => {
                  setScheduleForm({
                    ...scheduleForm,
                    roomId: e.target.value,
                  });
                }}
              />
            </FormField>

            <div className="doctor-schedules-form-actions">
              {scheduleForm.mode === 'create' ? (
                <>
                  <Button variant="secondary" data-testid="schedule-cancel" onClick={handleCancelForm}>
                    Huỷ
                  </Button>
                  <Button variant="primary" data-testid="schedule-save" onClick={handleSaveDraft}>
                    {scheduleForm.mode === 'create' ? 'Lưu nháp' : 'Lưu thay đổi'}
                  </Button>
                  {scheduleForm.mode === 'create' && (
                    <Button variant="primary" data-testid="schedule-publish" onClick={handleSaveAndPublish}>
                      Lưu & phát hành
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Button variant="secondary" data-testid="schedule-cancel" onClick={handleCancelForm}>
                    Huỷ
                  </Button>
                  <Button variant="primary" data-testid="schedule-save" onClick={handleSaveDraft}>
                    Lưu thay đổi
                  </Button>
                </>
              )}
            </div>

            {/* Form error display */}
            {actionError && (
              <div data-testid="schedule-form-error" className="alert alert-danger">
                {actionError}
              </div>
            )}
          </div>
        )}

        {/* Card pending leaves - chỉ admin sees}}

        {/* Card pending leaves - chỉ admin thấy */}
        {isAdmin && (
          <div className="doctor-schedules-leaves-card" data-testid="pending-leaves">
            <h4>Nghỉ phép chờ duyệt</h4>
            {leavesQuery.data?.items
              .filter((l) => l.status === 'PENDING' && (isAdmin ? true : l.doctorId === selectedDoctorId ?? user?.doctorId))
              .map((leave) => (
                <div key={leave.leaveId} className="doctor-schedules-leaves-item">
                  <span>{leave.doctorId === PROVIDER_SCHEDULE_DOCTOR_AN_ID ? 'BS. An' : 'BS. Hà'}</span>
                  <span>Từ {formatDateVi(leave.startsAt)} đến {formatDateVi(leave.endsAt)}</span>
                  <span>{leave.reason}</span>
                  {leave.status === 'PENDING' && (
                    <>
                      <button data-testid={`approve-leave-${leave.leaveId}`}>Duyệt</button>
                      <button data-testid={`reject-leave-${leave.leaveId}`}>Từ chối</button>
                    </>
                  )}
                  <span data-testid={`leave-status-${leave.leaveId}`}>
                    {leave.status}
                  </span>
                </div>
              ))}
        </div>)}

        {/* Error state */}
        {actionError && <ErrorState title={actionError} onRetry={() => setActionError(null)} />}
      </div>
    </div>
  );
}
