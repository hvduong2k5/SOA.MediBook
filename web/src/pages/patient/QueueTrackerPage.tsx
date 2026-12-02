import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { queueApi } from '@/api/endpoints/queue';
import { notificationsApi } from '@/api/endpoints/notifications';
import type { QueueTicketStatus } from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  ForbiddenState,
  OfflineBanner,
  PageHeader,
  PatientShell,
  RealtimeConnectionBadge,
  Skeleton,
  StatusBadge,
  ToastRegion,
  type BadgeTone,
  type ToastMessage,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import './PatientPages.css';

const STATUS_LABEL: Record<QueueTicketStatus, { label: string; tone: BadgeTone }> = {
  WAITING: { label: 'Đang chờ', tone: 'info' },
  CALLED: { label: 'Đã gọi số', tone: 'warning' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'success' },
  COMPLETED: { label: 'Hoàn tất', tone: 'success' },
  LATE: { label: 'Đến trễ', tone: 'warning' },
  NO_SHOW: { label: 'Vắng mặt', tone: 'danger' },
  TRANSFERRED: { label: 'Chuyển tuyến', tone: 'neutral' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
};

const TIMELINE_STEPS: { status: QueueTicketStatus; label: string }[] = [
  { status: 'WAITING', label: '1. Đã check-in & đang chờ' },
  { status: 'CALLED', label: '2. Đã gọi số vào phòng' },
  { status: 'IN_PROGRESS', label: '3. Đang khám bệnh' },
  { status: 'COMPLETED', label: '4. Hoàn tất lượt khám' },
];

export function QueueTrackerPage() {
  usePageMeta('Theo dõi số thứ tự', 'Theo dõi vị trí hàng đợi và trạng thái lượt khám theo thời gian thực.');

  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const prevStatusRef = useRef<QueueTicketStatus | null>(null);

  const listQuery = useQuery({
    queryKey: ['queue-tickets', 'me'],
    queryFn: () => queueApi.listMyQueueTickets({ page: 1, pageSize: 10 }),
    enabled: Boolean(user),
  });

  const activeTicketFromList =
    listQuery.data?.items.find(
      (t) => t.status === 'WAITING' || t.status === 'CALLED' || t.status === 'IN_PROGRESS',
    ) ?? listQuery.data?.items[0];

  const detailQuery = useQuery({
    queryKey: ['queue-tickets', 'detail', activeTicketFromList?.queueTicketId],
    queryFn: () => queueApi.getQueueTicket(activeTicketFromList!.queueTicketId),
    enabled: Boolean(activeTicketFromList?.queueTicketId),
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'me'],
    queryFn: () => notificationsApi.listMyNotifications({ page: 1, pageSize: 10 }),
    enabled: Boolean(user),
  });

  const ticket = detailQuery.data?.data ?? activeTicketFromList;

  // Notify via Toast + Badge when ticket transitions to CALLED without auto-navigating
  useEffect(() => {
    if (!ticket) return;
    if (prevStatusRef.current !== 'CALLED' && ticket.status === 'CALLED') {
      setToasts((prev) => [
        ...prev,
        {
          id: `called-${ticket.queueTicketId}-${Date.now()}`,
          title: `Đã gọi số ${ticket.ticketCode}!`,
          description: `Mời bạn vào ${ticket.roomName ?? 'phòng khám'} (${ticket.doctorName ?? 'Bác sĩ'}).`,
          tone: 'warning',
        },
      ]);
    }
    prevStatusRef.current = ticket.status;
  }, [ticket]);

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const unreadCount = (notificationsQuery.data?.items ?? []).filter((n) => !n.isRead).length;

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleManualResync = () => {
    void queryClient.invalidateQueries({ queryKey: ['queue-tickets'] });
  };

  const isForbidden =
    (listQuery.isError && listQuery.error instanceof ApiError && listQuery.error.status === 403) ||
    (detailQuery.isError && detailQuery.error instanceof ApiError && detailQuery.error.status === 403);

  const headerRight = (
    <div className="patient-header-actions">
      <StatusBadge
        label={`Thông báo (${unreadCount})`}
        tone={unreadCount > 0 ? 'warning' : 'neutral'}
      />
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
      <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
        Đăng xuất
      </Button>
    </div>
  );

  const banner =
    realtimeStatus !== 'connected' ? (
      <OfflineBanner
        message={
          realtimeStatus === 'reconnecting'
            ? 'Đang đồng bộ lại kết nối realtime. Vị trí hàng đợi sẽ cập nhật từ máy chủ.'
            : 'Mất kết nối realtime. Vui lòng bấm đồng bộ lại để cập nhật số thứ tự.'
        }
        onReconnect={handleManualResync}
      />
    ) : undefined;

  const currentIdx = ticket ? TIMELINE_STEPS.findIndex((s) => s.status === ticket.status) : -1;

  return (
    <PatientShell navItems={navItems} headerRight={headerRight} banner={banner}>
      <PageHeader
        title="Theo dõi số thứ tự"
        subtitle="Vị trí và thời gian chờ được đồng bộ trực tiếp từ hệ thống hàng đợi"
        breadcrumbs={[
          { label: 'Trang chủ', href: '/patient/dashboard' },
          { label: 'Theo dõi khám' },
        ]}
      />

      {ticket?.status === 'CALLED' && (
        <div className="auth-card__alert">
          <Alert tone="warning">
            Đã gọi số <strong>{ticket.ticketCode}</strong>! Mời bạn di chuyển đến{' '}
            <strong>{ticket.roomName ?? 'phòng khám'}</strong>.
          </Alert>
        </div>
      )}

      {listQuery.isLoading && <Skeleton height="180px" />}
      {isForbidden && (
        <ForbiddenState description="Bạn không có quyền xem thông tin hàng đợi này." />
      )}
      {listQuery.isError && !isForbidden && (
        <ErrorState
          title="Không thể tải thông tin số thứ tự"
          onRetry={() => void listQuery.refetch()}
        />
      )}

      {listQuery.isSuccess && !ticket && (
        <EmptyState
          title="Bạn chưa có số thứ tự đang chờ"
          description="Khi check-in tại quầy tiếp nhận, số thứ tự và vị trí chờ sẽ hiển thị tại đây."
          actionLabel="Xem lịch hẹn"
          onAction={() => navigate('/patient/appointments')}
        />
      )}

      {ticket && (
        <div className="queue-tracker-grid">
          <section className="queue-hero-ticket" aria-label="Thông tin phiếu khám">
            <div className="queue-hero-ticket__top">
              <div>
                <span className="queue-metric__label">SỐ THỨ TỰ CỦA BẠN</span>
                <div className="queue-hero-ticket__number">{ticket.ticketCode}</div>
              </div>
              <StatusBadge
                label={STATUS_LABEL[ticket.status].label}
                tone={STATUS_LABEL[ticket.status].tone}
              />
            </div>

            <div className="queue-hero-ticket__metrics">
              <div>
                <span className="queue-metric__label">Vị trí chờ hiện tại</span>
                <span className="queue-metric__value">
                  {ticket.position !== null ? `#${ticket.position}` : 'Đang cập nhật'}
                </span>
              </div>
              <div>
                <span className="queue-metric__label">Thời gian chờ dự kiến</span>
                <span className="queue-metric__value">
                  {ticket.estimatedWaitMinutes !== null
                    ? `${ticket.estimatedWaitMinutes} phút`
                    : 'Đang cập nhật'}
                </span>
              </div>
              <div>
                <span className="queue-metric__label">Phòng khám</span>
                <span className="queue-metric__value">{ticket.roomName ?? '—'}</span>
              </div>
              <div>
                <span className="queue-metric__label">Bác sĩ phụ trách</span>
                <span className="queue-metric__value">{ticket.doctorName ?? '—'}</span>
              </div>
            </div>

            <div>
              <Button variant="outline" size="sm" onClick={handleManualResync}>
                Làm mới từ máy chủ
              </Button>
            </div>
          </section>

          <aside className="patient-panel" aria-label="Tiến trình lượt khám">
            <h2 className="patient-panel__title">Tiến trình lượt khám</h2>
            <ul className="queue-timeline">
              {TIMELINE_STEPS.map((step, idx) => {
                const isDone = currentIdx > idx || ticket.status === 'COMPLETED';
                const isActive = currentIdx === idx && ticket.status !== 'COMPLETED';
                return (
                  <li
                    key={step.status}
                    className={`queue-timeline__step ${isActive ? 'queue-timeline__step--active' : ''} ${isDone ? 'queue-timeline__step--done' : ''}`.trim()}
                  >
                    {step.label}
                  </li>
                );
              })}
            </ul>
          </aside>
        </div>
      )}

      <ToastRegion
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </PatientShell>
  );
}
