import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { patientsApi } from '@/api/endpoints/patients';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import { queueApi } from '@/api/endpoints/queue';
import { notificationsApi } from '@/api/endpoints/notifications';
import { clinicalApi } from '@/api/endpoints/clinical';
import type { QueueTicket, QueueTicketStatus } from '@/api/types';
import {
  Button,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  PatientShell,
  QueueTicketCard,
  RealtimeConnectionBadge,
  Skeleton,
  StatusBadge,
  type BadgeTone,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import './PatientPages.css';

const APPOINTMENT_STATUS_LABEL: Record<string, { label: string; tone: BadgeTone }> = {
  PENDING: { label: 'Chờ xác nhận', tone: 'warning' },
  CONFIRMED: { label: 'Đã xác nhận', tone: 'info' },
  CHECKED_IN: { label: 'Đã check-in', tone: 'info' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'success' },
  COMPLETED: { label: 'Hoàn tất', tone: 'success' },
  CANCELLED: { label: 'Đã hủy', tone: 'danger' },
  NO_SHOW: { label: 'Vắng mặt', tone: 'neutral' },
};

const QUEUE_STATUS_MAP: Record<
  QueueTicketStatus,
  { label: string; tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  WAITING: { label: 'Đang chờ', tone: 'info' },
  CALLED: { label: 'Đã gọi số', tone: 'warning' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'success' },
  COMPLETED: { label: 'Hoàn tất', tone: 'success' },
  LATE: { label: 'Đến trễ', tone: 'warning' },
  NO_SHOW: { label: 'Vắng mặt', tone: 'danger' },
  TRANSFERRED: { label: 'Chuyển tuyến', tone: 'neutral' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
};

export function PatientDashboardPage() {
  usePageMeta('Dashboard bệnh nhân', 'Tổng quan lịch hẹn, số thứ tự, thông báo và hồ sơ khám.');

  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const [selectedTicket, setSelectedTicket] = useState<QueueTicket | null>(null);

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => authApi.getMe(),
    enabled: Boolean(user),
  });

  const patientProfileQuery = useQuery({
    queryKey: ['patients', 'me'],
    queryFn: () => patientsApi.getMe(),
    enabled: Boolean(user),
  });

  const appointmentsQuery = useQuery({
    queryKey: ['appointments', 'me'],
    queryFn: () => appointmentsApi.listAppointments({ page: 1, pageSize: 50, from: new Date().toISOString() }),
    enabled: Boolean(user),
  });

  const queueQuery = useQuery({
    queryKey: ['queue-tickets', 'me'],
    queryFn: () => queueApi.listMyQueueTickets({ page: 1, pageSize: 5 }),
    enabled: Boolean(user),
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'me'],
    queryFn: () => notificationsApi.listMyNotifications({ page: 1, pageSize: 10 }),
    enabled: Boolean(user),
  });

  const unreadNotificationsQuery = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => notificationsApi.listMyNotifications({ page: 1, pageSize: 1, unreadOnly: true }),
    enabled: Boolean(user),
  });

  const encountersQuery = useQuery({
    queryKey: ['encounters', 'me'],
    queryFn: () => clinicalApi.listMyPublishedEncounters({ page: 1, pageSize: 5 }),
    enabled: Boolean(user),
  });

  // Scheduling DTOs carry IDs only; resolve display names from the catalog.
  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', 'patient-dashboard'],
    queryFn: () => catalogApi.listDoctors({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });
  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'patient-dashboard'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 100 }),
    enabled: Boolean(user),
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const doctorNameById = new Map(
    (doctorsQuery.data?.items ?? []).map((d) => [d.id, d.fullName]),
  );
  const specialtyNameById = new Map(
    (specialtiesQuery.data?.items ?? []).map((s) => [s.id, s.name]),
  );

  const appointments = appointmentsQuery.data?.items ?? [];
  const upcomingAppointments = appointments.filter(
    (a) => !a.queueTicketId && (a.status === 'PENDING' || a.status === 'CONFIRMED'),
  );
  const tickets = queueQuery.data?.items ?? [];
  const activeTicket =
    tickets.find((t) => t.status === 'WAITING' || t.status === 'CALLED' || t.status === 'IN_PROGRESS');
  const notifications = notificationsQuery.data?.items ?? [];
  const unreadCount = unreadNotificationsQuery.data?.total ?? 0;
  const encounters = encountersQuery.data?.items ?? [];

  const displayName =
    patientProfileQuery.data?.data.fullName ?? meQuery.data?.data.fullName ?? user.fullName;
  const patientCode = patientProfileQuery.data?.data.patientCode;

  const headerRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
    </div>
  );

  return (
    <PatientShell
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      headerRight={headerRight}
    >
      <div className="dashboard-hero">
        <PageHeader
          title="Dashboard bệnh nhân"
          subtitle={`Xin chào, ${displayName}${patientCode ? ` · Mã BN: ${patientCode}` : ''} — tổng quan lịch khám và thông tin sức khỏe.`}
        />
        <div className="dashboard-hero__actions">
          <Link to="/patient/book">
            <Button>Đặt lịch khám</Button>
          </Link>
          <Link to="/patient/profile">
            <Button variant="outline">Hồ sơ cá nhân</Button>
          </Link>
        </div>
      </div>

      <section className="patient-summary-grid" aria-label="Tổng quan nhanh">
        <article className="patient-summary-card">
          <span className="patient-summary-card__label">Lịch hẹn sắp tới</span>
          <span className="patient-summary-card__value">
            {appointmentsQuery.isLoading ? '—' : upcomingAppointments.length}
          </span>
          <span className="dashboard-summary-pill">
            {upcomingAppointments.length > 0 ? 'Đã xác nhận lịch' : 'Chưa có lịch'}
          </span>
        </article>
        <article className="patient-summary-card">
          <span className="patient-summary-card__label">Phiếu đang chờ</span>
          <span className="patient-summary-card__value">
            {queueQuery.isLoading
              ? '—'
              : activeTicket?.position !== null && activeTicket?.position !== undefined
                ? `#${activeTicket.position}`
                : activeTicket ? (activeTicket.status === 'CALLED' ? 'Đã gọi' : activeTicket.status === 'IN_PROGRESS' ? 'Đang khám' : 'Đang chờ') : 'Không có'}
          </span>
          <span className="dashboard-summary-pill dashboard-summary-pill--warning">
            {activeTicket ? `Số ${activeTicket.ticketCode}` : 'Chưa check-in'}
          </span>
        </article>
        <article className="patient-summary-card">
          <span className="patient-summary-card__label">Thông báo mới</span>
          <span className="patient-summary-card__value">
            {unreadNotificationsQuery.isLoading ? '—' : unreadCount}
          </span>
          <span className="dashboard-summary-pill dashboard-summary-pill--teal">
            {unreadCount} chưa đọc
          </span>
        </article>
        <article className="patient-summary-card">
          <span className="patient-summary-card__label">Kết quả đã công bố</span>
          <span className="patient-summary-card__value">
            {encountersQuery.isLoading ? '—' : encounters.length}
          </span>
          <span className="dashboard-summary-pill dashboard-summary-pill--success">
            Hồ sơ điện tử
          </span>
        </article>
      </section>

      <div className="dashboard-main-grid">
        {/* Cột trái (8 cột): Lịch hẹn sắp tới */}
        <section className="patient-panel" aria-labelledby="appointments-section-heading">
          <div className="patient-panel__head">
            <div>
              <h2 id="appointments-section-heading" className="patient-panel__title">
                Lịch hẹn sắp tới
              </h2>
              <p className="patient-list-item__meta">Thông tin đồng bộ từ hệ thống lịch hẹn</p>
            </div>
            <Link to="/patient/book">
              <Button size="sm" variant="outline">
                Đặt lịch mới
              </Button>
            </Link>
          </div>

          {appointmentsQuery.isLoading && <Skeleton height="120px" />}
          {appointmentsQuery.isError && (
            <ErrorState
              title="Không thể tải danh sách lịch hẹn"
              onRetry={() => void appointmentsQuery.refetch()}
            />
          )}
          {appointmentsQuery.isSuccess && upcomingAppointments.length === 0 && (
            <EmptyState
              title="Chưa có lịch hẹn sắp tới"
              description="Đặt lịch hẹn với bác sĩ phù hợp ngay."
              actionLabel="Tìm bác sĩ"
              onAction={() => navigate('/doctors')}
            />
          )}
          {appointmentsQuery.isSuccess && upcomingAppointments.length > 0 && (
            <ul className="patient-list">
              {upcomingAppointments.map((apt) => {
                const badge = APPOINTMENT_STATUS_LABEL[apt.status] ?? {
                  label: apt.status,
                  tone: 'neutral' as BadgeTone,
                };
                return (
                  <li key={apt.id} className="patient-list-item">
                    <div className="patient-list-item__row">
                      <span className="patient-list-item__title">
                        {apt.specialtyName ??
                          (apt.specialtyId ? specialtyNameById.get(apt.specialtyId) : undefined) ??
                          'Khám bệnh'}{' '}
                        — {apt.doctorName ?? doctorNameById.get(apt.doctorId) ?? 'Bác sĩ'}
                      </span>
                      <StatusBadge label={badge.label} tone={badge.tone} />
                    </div>
                    <p className="patient-list-item__meta">
                      {apt.scheduledDate} · {apt.startTime}
                      {apt.endTime ? ` – ${apt.endTime}` : ''}
                    </p>
                    {apt.branchName && (
                      <p className="patient-list-item__meta">{apt.branchName}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Cột phải (4 cột): Theo dõi hàng đợi */}
        <section className="patient-panel" aria-labelledby="queue-section-heading">
          <div className="patient-panel__head">
            <div>
              <h2 id="queue-section-heading" className="patient-panel__title">
                Số thứ tự hiện tại
              </h2>
              <p className="patient-list-item__meta">Cập nhật gần realtime</p>
            </div>
          </div>

          {queueQuery.isLoading && <Skeleton height="120px" />}
          {queueQuery.isError && (
            <ErrorState
              title="Không thể tải trạng thái hàng đợi"
              onRetry={() => void queueQuery.refetch()}
            />
          )}
          {queueQuery.isSuccess && !activeTicket && (
            <EmptyState
              title="Bạn chưa có số thứ tự đang chờ"
              description="Khi check-in tại quầy tiếp nhận, số thứ tự sẽ hiển thị tại đây."
              actionLabel="Xem lịch khám bác sĩ"
              onAction={() => navigate('/doctors')}
            />
          )}
          {queueQuery.isSuccess && activeTicket && (
            <button
              type="button"
              className="patient-queue-trigger"
              onClick={() => setSelectedTicket(activeTicket)}
              aria-label={`Xem chi tiết số thứ tự ${activeTicket.ticketCode}`}
            >
              <QueueTicketCard
                ticketNumber={activeTicket.ticketCode}
                statusLabel={QUEUE_STATUS_MAP[activeTicket.status].label}
                statusTone={QUEUE_STATUS_MAP[activeTicket.status].tone}
                position={activeTicket.position}
                estimatedWaitMinutes={activeTicket.estimatedWaitMinutes}
                roomName={activeTicket.roomName}
                doctorName={activeTicket.doctorName}
              />
            </button>
          )}
        </section>
      </div>

      <div className="dashboard-secondary-grid">
        {/* Thông báo gần đây */}
        <section className="patient-panel" aria-labelledby="notifications-section-heading">
          <div className="patient-panel__head">
            <h2 id="notifications-section-heading" className="patient-panel__title">
              Thông báo mới
            </h2>
            <StatusBadge
              label={`${unreadCount} chưa đọc`}
              tone={unreadCount > 0 ? 'warning' : 'neutral'}
            />
          </div>

          {notificationsQuery.isLoading && <Skeleton height="120px" />}
          {notificationsQuery.isError && (
            <ErrorState
              title="Không thể tải thông báo"
              onRetry={() => void notificationsQuery.refetch()}
            />
          )}
          {notificationsQuery.isSuccess && notifications.length === 0 && (
            <EmptyState
              title="Chưa có thông báo nào"
              description="Các cập nhật về lịch hẹn và kết quả khám sẽ xuất hiện tại đây."
            />
          )}
          {notificationsQuery.isSuccess && notifications.length > 0 && (
            <ul className="patient-list">
              {notifications.map((notif) => (
                <li
                  key={notif.id}
                  className={`patient-list-item ${!notif.isRead ? 'patient-list-item--unread' : ''}`.trim()}
                >
                  <div className="dashboard-notif-row">
                    <span className="dashboard-notif-icon" aria-hidden="true">
                      !
                    </span>
                    <div>
                      <div className="patient-list-item__row">
                        <span className="patient-list-item__title">{notif.title}</span>
                        {!notif.isRead && <StatusBadge label="Mới" tone="info" />}
                      </div>
                      <p className="patient-list-item__meta">{notif.message}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Hồ sơ khám đã công bố */}
        <section className="patient-panel" aria-labelledby="encounters-section-heading">
          <div className="patient-panel__head">
            <h2 id="encounters-section-heading" className="patient-panel__title">
              Hồ sơ khám đã công bố
            </h2>
          </div>

          {encountersQuery.isLoading && <Skeleton height="120px" />}
          {encountersQuery.isError && (
            <ErrorState
              title="Không thể tải hồ sơ khám"
              onRetry={() => void encountersQuery.refetch()}
            />
          )}
          {encountersQuery.isSuccess && encounters.length === 0 && (
            <EmptyState
              title="Chưa có hồ sơ khám được công bố"
              description="Kết quả khám và đơn thuốc sau khi bác sĩ công bố sẽ hiển thị tại đây."
            />
          )}
          {encountersQuery.isSuccess && encounters.length > 0 && (
            <ul className="patient-list">
              {encounters.map((enc) => (
                <li key={enc.id} className="patient-list-item">
                  <div className="patient-list-item__row">
                    <span className="patient-list-item__title">
                      {enc.specialtyName ?? 'Khám bệnh'} · {enc.visitDate}
                    </span>
                    <StatusBadge label="Đã công bố" tone="success" />
                  </div>
                  <p className="patient-list-item__meta">Bác sĩ: {enc.doctorName}</p>
                  {enc.diagnosis && (
                    <p className="patient-list-item__meta">Chẩn đoán: {enc.diagnosis}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <Modal
        open={Boolean(selectedTicket)}
        title={`Chi tiết số thứ tự ${selectedTicket?.ticketCode ?? ''}`}
        onClose={() => setSelectedTicket(null)}
        footer={
          <Button variant="outline" onClick={() => setSelectedTicket(null)}>
            Đóng
          </Button>
        }
      >
        {selectedTicket && (
          <div className="patient-modal-details">
            <div className="patient-modal-details__row">
              <span>Mã số</span>
              <strong>{selectedTicket.ticketCode}</strong>
            </div>
            <div className="patient-modal-details__row">
              <span>Trạng thái</span>
              <strong>{QUEUE_STATUS_MAP[selectedTicket.status].label}</strong>
            </div>
            <div className="patient-modal-details__row">
              <span>Vị trí trong hàng đợi</span>
              <strong>
                {selectedTicket.position !== null ? `#${selectedTicket.position}` : 'Không còn chờ'}
              </strong>
            </div>
            <div className="patient-modal-details__row">
              <span>Ước tính chờ</span>
              <strong>
                {selectedTicket.estimatedWaitMinutes !== null
                  ? `${selectedTicket.estimatedWaitMinutes} phút`
                  : '—'}
              </strong>
            </div>
            {selectedTicket.roomName && (
              <div className="patient-modal-details__row">
                <span>Phòng khám</span>
                <strong>{selectedTicket.roomName}</strong>
              </div>
            )}
            {selectedTicket.doctorName && (
              <div className="patient-modal-details__row">
                <span>Bác sĩ</span>
                <strong>{selectedTicket.doctorName}</strong>
              </div>
            )}
          </div>
        )}
      </Modal>
    </PatientShell>
  );
}
