import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import type { Appointment, AppointmentStatus } from '@/api/types';
import {
  Alert,
  Button,
  DataTable,
  DatePicker,
  EmptyState,
  ErrorState,
  ForbiddenState,
  FormField,
  Input,
  Modal,
  PageHeader,
  PatientShell,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
  TimeSlotGrid,
  type BadgeTone,
  type DataTableColumn,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import './PatientPages.css';

const STATUS_META: Record<AppointmentStatus, { label: string; tone: BadgeTone }> = {
  PENDING: { label: 'Chờ xác nhận', tone: 'warning' },
  CONFIRMED: { label: 'Đã xác nhận', tone: 'info' },
  CHECKED_IN: { label: 'Đã check-in', tone: 'info' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'success' },
  COMPLETED: { label: 'Hoàn tất', tone: 'success' },
  CANCELLED: { label: 'Đã hủy', tone: 'danger' },
  NO_SHOW: { label: 'Vắng mặt (NO_SHOW)', tone: 'neutral' },
  EXPIRED: { label: 'Quá hạn check-in', tone: 'neutral' },
};

function mapAppointmentActionError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'INVALID_STATE_TRANSITION':
        return 'Lịch hẹn đã đổi trạng thái. Hãy đóng cửa sổ và kiểm tra lại lịch.';
      case 'SLOT_ALREADY_BOOKED':
        return 'Khung giờ mới đã có người đặt. Vui lòng chọn khung giờ khác.';
      case 'RESCHEDULE_DEADLINE_PASSED':
        return 'Đã quá thời hạn cho phép đổi lịch theo chính sách phòng khám.';
      case 'CANCEL_DEADLINE_PASSED':
        return 'Đã quá thời hạn cho phép hủy lịch trực tuyến. Vui lòng liên hệ quầy tiếp nhận.';
      case 'VALIDATION_ERROR':
        return err.message || 'Vui lòng nhập đầy đủ thông tin hợp lệ.';
      case 'FORBIDDEN':
        return 'Bạn không có quyền thao tác trên lịch hẹn này.';
      default:
        return 'Không thể thực hiện thao tác. Vui lòng thử lại.';
    }
  }
  return 'Đã có lỗi kết nối. Vui lòng thử lại.';
}

export function AppointmentsPage() {
  usePageMeta('Danh sách lịch hẹn', 'Theo dõi, xem lịch sử, đổi lịch và hủy lịch hẹn khám.');

  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [page, setPage] = useState(1);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<Appointment | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleSlotId, setRescheduleSlotId] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');

  const [cancelTarget, setCancelTarget] = useState<Appointment | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  );

  // Scheduling returns IDs only (no doctor/specialty/branch names in the DTO);
  // resolve display names from the catalog so rows never show a blank doctor.
  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', 'appointments'],
    queryFn: () => catalogApi.listDoctors({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'appointments'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const branchesQuery = useQuery({
    queryKey: ['catalog', 'branches', 'appointments'],
    queryFn: () => catalogApi.listBranches({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const enrichAppointment = (a: Appointment): Appointment => ({
    ...a,
    doctorName:
      a.doctorName ??
      (doctorsQuery.data?.items ?? []).find((d) => d.id === a.doctorId)?.fullName,
    specialtyName:
      a.specialtyName ??
      (a.specialtyId
        ? (specialtiesQuery.data?.items ?? []).find((s) => s.id === a.specialtyId)?.name
        : undefined),
    branchName:
      a.branchName ??
      (branchesQuery.data?.items ?? []).find((b) => b.id === a.branchId)?.name,
  });

  const listQuery = useQuery({
    queryKey: ['appointments', 'list', { status: statusFilter, date: dateFilter, page }],
    queryFn: () =>
      appointmentsApi.listAppointments({
        page,
        pageSize: 10,
        status: statusFilter || undefined,
        date: dateFilter || undefined,
      }),
    enabled: Boolean(user),
  });

  useEffect(() => {
    const first = listQuery.data?.items?.[0];
    if (first && !detailId) {
      setDetailId(first.id);
    }
  }, [listQuery.data, detailId]);

  const detailQuery = useQuery({
    queryKey: ['appointments', 'detail', detailId],
    queryFn: () => appointmentsApi.getAppointment(detailId!),
    enabled: Boolean(detailId),
  });

  const historyQuery = useQuery({
    queryKey: ['appointments', 'history', detailId],
    queryFn: () => appointmentsApi.listAppointmentHistory(detailId!),
    enabled: Boolean(detailId),
  });

  const rescheduleSlotsQuery = useQuery({
    queryKey: ['slots', 'reschedule', rescheduleTarget?.doctorId, rescheduleDate],
    queryFn: () =>
      appointmentsApi.getSlotAvailability({
        doctorId: rescheduleTarget!.doctorId,
        fromDate: rescheduleDate,
        toDate: rescheduleDate,
      }),
    enabled: Boolean(rescheduleTarget && rescheduleDate),
  });

  const rescheduleMutation = useMutation({
    mutationFn: () => {
      const slot = rescheduleSlotsQuery.data?.items.find((s) => s.slotId === rescheduleSlotId);
      if (!rescheduleTarget || !slot) {
        throw new Error('Missing slot');
      }
      return appointmentsApi.rescheduleAppointment(rescheduleTarget.id, {
        newSlotId: slot.slotId,
        reason: rescheduleReason.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      setFeedback({ tone: 'success', text: 'Đổi lịch hẹn thành công.' });
      setRescheduleTarget(null);
      setRescheduleSlotId('');
      setRescheduleReason('');
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      if (detailId === res.data.id) {
        void queryClient.invalidateQueries({ queryKey: ['appointments', 'detail', detailId] });
        void queryClient.invalidateQueries({ queryKey: ['appointments', 'history', detailId] });
      }
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      }
      setFeedback({ tone: 'danger', text: mapAppointmentActionError(err) });
      void rescheduleSlotsQuery.refetch();
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      appointmentsApi.cancelAppointment(cancelTarget!.id, { reason: cancelReason.trim() }),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã hủy lịch hẹn.' });
      setCancelTarget(null);
      setCancelReason('');
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      }
      setFeedback({ tone: 'danger', text: mapAppointmentActionError(err) });
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (appointmentId: string) => appointmentsApi.confirmAppointment(appointmentId),
    onSuccess: () => {
      setFeedback({ tone: 'success', text: 'Đã xác nhận lịch hẹn.' });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      if (detailId) {
        void queryClient.invalidateQueries({ queryKey: ['appointments', 'detail', detailId] });
        void queryClient.invalidateQueries({ queryKey: ['appointments', 'history', detailId] });
      }
    },
    onError: (err) => {
      setFeedback({ tone: 'danger', text: mapAppointmentActionError(err) });
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const isPatient = user.roles.includes('PATIENT');
  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const canModify = (apt: Appointment) =>
    !apt.queueTicketId && (apt.status === 'PENDING' || apt.status === 'CONFIRMED');

  const openReschedule = (apt: Appointment) => {
    setFeedback(null);
    setRescheduleTarget(apt);
    setRescheduleDate(apt.scheduledDate);
    setRescheduleSlotId('');
    setRescheduleReason('');
  };

  const openCancel = (apt: Appointment) => {
    setFeedback(null);
    setCancelTarget(apt);
    setCancelReason('');
  };

  const handleCancelSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!cancelReason.trim()) {
      setFeedback({ tone: 'danger', text: 'Vui lòng nhập lý do hủy lịch.' });
      return;
    }
    cancelMutation.mutate();
  };

  const columns: DataTableColumn<Appointment>[] = [
    {
      key: 'time',
      header: 'Ngày & Giờ',
      render: (row) =>
        `${row.scheduledDate} · ${row.startTime}${row.endTime ? ` – ${row.endTime}` : ''}`,
    },
    {
      key: 'doctor',
      header: 'Bác sĩ / Chuyên khoa',
      render: (row) => `${row.doctorName ?? 'Bác sĩ'} (${row.specialtyName ?? 'Khám bệnh'})`,
    },
    {
      key: 'room',
      header: 'Cơ sở / Phòng',
      render: (row) => row.roomName ?? row.branchName ?? '—',
    },
    {
      key: 'status',
      header: 'Trạng thái',
      render: (row) => {
        const meta = STATUS_META[row.status];
        return <StatusBadge label={meta.label} tone={meta.tone} />;
      },
    },
    {
      key: 'actions',
      header: 'Thao tác',
      render: (row) => (
        <div className="patient-item-actions">
          <Button size="sm" variant="outline" onClick={() => setDetailId(row.id)}>
            Chi tiết
          </Button>
          {canModify(row) && (
            <>
              <Button size="sm" variant="outline" onClick={() => openReschedule(row)}>
                Đổi lịch
              </Button>
              <Button size="sm" variant="outline" onClick={() => openCancel(row)}>
                Hủy
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const realtimeBadge = (
    <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
  );

  const isForbiddenError =
    listQuery.isError && listQuery.error instanceof ApiError && listQuery.error.status === 403;

  const content = (
    <>
      <div className="dashboard-hero">
        <PageHeader
          title="Danh sách lịch hẹn"
          subtitle="Theo dõi, xem chi tiết, đổi hoặc hủy lịch theo quy định cơ sở y tế."
          breadcrumbs={[
            { label: 'Trang chủ', href: isPatient ? '/patient/dashboard' : '/' },
            { label: 'Lịch hẹn của tôi' },
          ]}
        />
        {isPatient && (
          <Link to="/patient/book">
            <Button>Đặt lịch mới</Button>
          </Link>
        )}
      </div>

      {feedback && !rescheduleTarget && !cancelTarget && (
        <div className="auth-card__alert">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      )}

      <section className="patient-panel">
        <div className="appointments-filters">
          <div className="appointments-filters__field">
            <FormField id="apt-status-filter" label="Trạng thái">
              <Select
                id="apt-status-filter"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                options={[
                  { value: '', label: 'Tất cả trạng thái' },
                  { value: 'CONFIRMED', label: 'Đã xác nhận' },
                  { value: 'PENDING', label: 'Chờ xác nhận' },
                  { value: 'COMPLETED', label: 'Hoàn tất' },
                  { value: 'CANCELLED', label: 'Đã hủy' },
                  { value: 'EXPIRED', label: 'Quá hạn check-in' },
                ]}
              />
            </FormField>
          </div>
          <div className="appointments-filters__field">
            <FormField id="apt-date-filter" label="Ngày khám">
              <DatePicker
                id="apt-date-filter"
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  setPage(1);
                }}
              />
            </FormField>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setStatusFilter('');
              setDateFilter('');
              setPage(1);
            }}
          >
            Xóa lọc
          </Button>
        </div>

        <div className="appointments-tabs" role="tablist" aria-label="Lọc nhanh trạng thái">
          <button
            type="button"
            className={`appointments-tab ${statusFilter === '' ? 'appointments-tab--active' : ''}`.trim()}
            onClick={() => {
              setStatusFilter('');
              setPage(1);
            }}
          >
            Tất cả
          </button>
          <button
            type="button"
            className={`appointments-tab ${statusFilter === 'CONFIRMED' ? 'appointments-tab--active' : ''}`.trim()}
            onClick={() => {
              setStatusFilter('CONFIRMED');
              setPage(1);
            }}
          >
            Đã xác nhận
          </button>
          <button
            type="button"
            className={`appointments-tab ${statusFilter === 'COMPLETED' ? 'appointments-tab--active' : ''}`.trim()}
            onClick={() => {
              setStatusFilter('COMPLETED');
              setPage(1);
            }}
          >
            Đã hoàn thành
          </button>
          <button
            type="button"
            className={`appointments-tab ${statusFilter === 'CANCELLED' ? 'appointments-tab--active' : ''}`.trim()}
            onClick={() => {
              setStatusFilter('CANCELLED');
              setPage(1);
            }}
          >
            Đã hủy
          </button>
        </div>

        {listQuery.isLoading && <Skeleton height="160px" />}
        {isForbiddenError && (
          <ForbiddenState description="Bạn không có quyền truy cập danh sách lịch hẹn này." />
        )}
        {listQuery.isError && !isForbiddenError && (
          <ErrorState
            title="Không thể tải danh sách lịch hẹn"
            onRetry={() => void listQuery.refetch()}
          />
        )}
        {listQuery.isSuccess && listQuery.data.items.length === 0 && (
          <EmptyState
            title="Không có lịch hẹn nào phù hợp"
            description="Thử thay đổi bộ lọc hoặc đặt lịch khám mới."
            actionLabel={isPatient ? 'Đặt lịch khám' : undefined}
            onAction={isPatient ? () => navigate('/patient/book') : undefined}
          />
        )}
        {listQuery.isSuccess && listQuery.data.items.length > 0 && (
          <div className="appointments-split">
            <div>
              <DataTable
                columns={columns}
                rows={listQuery.data.items.map(enrichAppointment)}
                getRowKey={(row) => row.id}
                page={listQuery.data.page}
                pageSize={listQuery.data.pageSize}
                total={listQuery.data.total}
                onPageChange={setPage}
              />
            </div>

            <aside className="patient-panel" aria-label="Chi tiết lịch hẹn">
              <h2 className="patient-panel__title">Chi tiết lịch hẹn</h2>
              {detailQuery.isLoading && <Skeleton height="120px" />}
              {detailQuery.isError && (
                <ErrorState
                  title="Không thể tải chi tiết lịch hẹn"
                  onRetry={() => void detailQuery.refetch()}
                />
              )}
              {detailQuery.data?.data && (
                <div className="patient-modal-details">
                  <div className="appointments-detail-meta">
                    <div className="patient-modal-details__row">
                      <span>Bác sĩ</span>
                      <strong>{enrichAppointment(detailQuery.data.data).doctorName ?? '—'}</strong>
                    </div>
                    <div className="patient-modal-details__row">
                      <span>Chuyên khoa</span>
                      <strong>{enrichAppointment(detailQuery.data.data).specialtyName ?? '—'}</strong>
                    </div>
                    <div className="patient-modal-details__row">
                      <span>Phòng khám</span>
                      <strong>{detailQuery.data.data.roomName ?? '—'}</strong>
                    </div>
                    <div className="patient-modal-details__row">
                      <span>Thời gian</span>
                      <strong>
                        {detailQuery.data.data.scheduledDate} ·{' '}
                        {detailQuery.data.data.startTime}
                        {detailQuery.data.data.endTime
                          ? ` – ${detailQuery.data.data.endTime}`
                          : ''}
                      </strong>
                    </div>
                    <div className="patient-modal-details__row">
                      <span>Trạng thái</span>
                      <StatusBadge
                        label={STATUS_META[detailQuery.data.data.status].label}
                        tone={STATUS_META[detailQuery.data.data.status].tone}
                      />
                    </div>
                  </div>

                  {canModify(detailQuery.data.data) && (
                  <div className="appointments-guidance">
                    Vui lòng có mặt trước giờ hẹn 15 phút tại quầy tiếp đón để hoàn tất thủ tục
                    check-in.
                  </div>
                  )}

                  {canModify(detailQuery.data.data) && (
                    <div className="patient-item-actions">
                      {detailQuery.data.data.status === 'PENDING' &&
                        user.permissions.includes('appointment.manage') && (
                          <Button
                            size="sm"
                            onClick={() => confirmMutation.mutate(detailQuery.data!.data.id)}
                            disabled={confirmMutation.isPending}
                          >
                            Xác nhận lịch
                          </Button>
                        )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openReschedule(detailQuery.data!.data)}
                      >
                        Đổi lịch
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openCancel(detailQuery.data!.data)}
                      >
                        Hủy lịch
                      </Button>
                    </div>
                  )}

                  <h3 className="patient-panel__title">Lịch sử thay đổi</h3>
                  {historyQuery.isLoading && <Skeleton height="80px" />}
                  {historyQuery.isSuccess && historyQuery.data.items.length === 0 && (
                    <p className="patient-list-item__meta">Chưa có lịch sử ghi nhận.</p>
                  )}
                  {historyQuery.isSuccess && historyQuery.data.items.length > 0 && (
                    <ul className="appointments-timeline">
                      {historyQuery.data.items.map((h) => (
                        <li key={h.id} className="appointments-timeline__item">
                          <span className="appointments-timeline__title">
                            {h.eventType} → {h.toStatus}
                          </span>
                          <p className="appointments-timeline__meta">
                            {h.actorRole ?? 'SYSTEM'} ·{' '}
                            {new Date(h.occurredAt).toLocaleString('vi-VN')}
                            {h.reason ? ` · ${h.reason}` : ''}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </aside>
          </div>
        )}
      </section>

      <Modal
        open={Boolean(rescheduleTarget)}
        title="Đổi lịch hẹn"
        onClose={() => setRescheduleTarget(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setRescheduleTarget(null)}>
              Hủy
            </Button>
            <Button
              disabled={!rescheduleSlotId || rescheduleMutation.isPending}
              loading={rescheduleMutation.isPending}
              onClick={() => rescheduleMutation.mutate()}
            >
              Xác nhận đổi lịch
            </Button>
          </>
        }
      >
        <div className="auth-form">
          {feedback?.tone === 'danger' && <Alert tone="danger">{feedback.text}</Alert>}
          <FormField id="reschedule-date" label="Ngày khám mới">
            <DatePicker
              id="reschedule-date"
              value={rescheduleDate}
              onChange={(e) => {
                setRescheduleDate(e.target.value);
                setRescheduleSlotId('');
              }}
            />
          </FormField>

          {rescheduleSlotsQuery.isLoading && <Skeleton height="80px" />}
          {rescheduleSlotsQuery.isSuccess && (
            <TimeSlotGrid
              selectedId={rescheduleSlotId}
              onSelect={setRescheduleSlotId}
              slots={rescheduleSlotsQuery.data.items.map((s) => ({
                id: s.slotId,
                label: `${s.startTime} – ${s.endTime}`,
                remaining: s.remaining,
                disabled: s.status !== 'AVAILABLE' || s.remaining <= 0,
              }))}
            />
          )}

          <FormField id="reschedule-reason" label="Lý do đổi lịch (tùy chọn)">
            <Input
              id="reschedule-reason"
              value={rescheduleReason}
              onChange={(e) => setRescheduleReason(e.target.value)}
            />
          </FormField>
        </div>
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        title="Hủy lịch hẹn"
        onClose={() => setCancelTarget(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setCancelTarget(null)}>
              Đóng
            </Button>
            <Button
              loading={cancelMutation.isPending}
              disabled={cancelMutation.isPending}
              onClick={() => {
                if (!cancelReason.trim()) {
                  setFeedback({ tone: 'danger', text: 'Vui lòng nhập lý do hủy lịch.' });
                  return;
                }
                cancelMutation.mutate();
              }}
            >
              Xác nhận hủy lịch
            </Button>
          </>
        }
      >
        <form onSubmit={handleCancelSubmit} className="auth-form" noValidate>
          {feedback?.tone === 'danger' && <Alert tone="danger">{feedback.text}</Alert>}
          <Alert tone="warning">
            Lưu ý chính sách hủy lịch: vui lòng hủy trước giờ khám theo quy định của phòng khám.
          </Alert>
          <FormField id="cancel-reason" label="Lý do hủy lịch" required>
            <Input
              id="cancel-reason"
              placeholder="Nhập lý do hủy..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </FormField>
        </form>
      </Modal>
    </>
  );

  if (isPatient) {
    return (
      <PatientShell
        navItems={navItems}
        user={user}
        onLogout={handleLogout}
        headerRight={<div className="patient-header-actions">{realtimeBadge}</div>}
      >
        {content}
      </PatientShell>
    );
  }

  return (
    <StaffShell
      roleLabel={getStaffRoleLabel(user)}
      pageTitle="Danh sách lịch hẹn"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={realtimeBadge}
    >
      {content}
    </StaffShell>
  );
}
