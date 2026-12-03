import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import { patientsApi } from '@/api/endpoints/patients';
import { queueApi } from '@/api/endpoints/queue';
import { ApiError } from '@/api/errors';
import type { DoctorOperationalState, QueueTicket } from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  RealtimeConnectionBadge,
  Skeleton,
  StaffShell,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import {
  fallbackPatientName,
  formatCheckInTime,
  priorityLabel,
  todayYmd,
} from '@/pages/reception/queueBoardModel';
import { maskPatientName, splitDoctorQueue } from '@/pages/doctor/doctorQueueModel';
import './DoctorAssignedQueuePage.css';

const STATE_LABEL: Record<DoctorOperationalState, string> = {
  AVAILABLE: 'Đang nhận bệnh',
  BUSY: 'Đang khám',
  ON_BREAK: 'Tạm nghỉ',
  OFFLINE: 'Ngoài ca',
};

const STATE_TONE: Record<DoctorOperationalState, 'success' | 'info' | 'warning' | 'neutral'> = {
  AVAILABLE: 'success',
  BUSY: 'info',
  ON_BREAK: 'warning',
  OFFLINE: 'neutral',
};

const STATUS_LABEL: Record<string, string> = {
  WAITING: 'Đang chờ',
  LATE: 'Đến trễ',
  CALLED: 'Đã gọi',
  IN_PROGRESS: 'Đang khám',
  COMPLETED: 'Đã hoàn tất',
  NO_SHOW: 'Không đến',
  TRANSFERRED: 'Đã chuyển',
  CANCELLED: 'Đã huỷ',
};

function mapQueueActionError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'QUEUE_ORDER_CONFLICT':
        return 'Không còn lượt phù hợp hoặc bác sĩ đang bận.';
      case 'INVALID_STATE_TRANSITION':
        return 'Lượt này không ở trạng thái cho phép.';
      case 'FORBIDDEN':
        return 'Bạn không có quyền với lượt này.';
      case 'VALIDATION_ERROR':
        return 'Dữ liệu không hợp lệ.';
      case 'RATE_LIMITED':
        return `Quá nhiều yêu cầu, thử lại sau ${error.retryAfterSeconds ?? 5} giây.`;
      default:
        return 'Hệ thống tạm thời không khả dụng.';
    }
  }
  return 'Hệ thống tạm thời không khả dụng.';
}

export function DoctorAssignedQueuePage(): JSX.Element {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const [actionError, setActionError] = useState<string | null>(null);

  const doctorId = user?.doctorId ?? null;
  const branchId = user?.branchId ?? null;
  const date = todayYmd();
  const canCall = user?.permissions.includes('queue.call') ?? false;
  const canStart = user?.permissions.includes('queue.start') ?? false;
  const canComplete = user?.permissions.includes('queue.complete') ?? false;
  const canManageStatus = user?.permissions.includes('doctor.status.manage.self') ?? false;

  const ticketsQuery = useQuery({
    queryKey: ['queue-tickets', 'assigned', doctorId, date],
    queryFn: () =>
      queueApi.listQueueTickets({ doctorId: doctorId ?? undefined, date, pageSize: 100 }),
    enabled: Boolean(doctorId),
    staleTime: 30_000,
  });

  const patientsQuery = useQuery({
    queryKey: ['queue-tickets', 'patients', branchId],
    queryFn: () => patientsApi.listPatients({ branchId: branchId ?? undefined, pageSize: 100 }),
    enabled: Boolean(branchId),
    staleTime: 30_000,
  });

  const roomsQuery = useQuery({
    queryKey: ['queue-tickets', 'rooms', branchId],
    queryFn: () => catalogApi.listRooms({ branchId: branchId ?? undefined, pageSize: 100 }),
    enabled: Boolean(branchId),
    staleTime: 30_000,
  });

  const statusQuery = useQuery({
    queryKey: ['queue-tickets', 'doctor-status', doctorId],
    queryFn: () => queueApi.getDoctorOperationalStatus(doctorId ?? ''),
    enabled: Boolean(doctorId),
    staleTime: 30_000,
  });

  const invalidateSnapshot = () => {
    void queryClient.invalidateQueries({ queryKey: ['queue-tickets', 'assigned'] });
    void queryClient.invalidateQueries({ queryKey: ['queue-tickets', 'doctor-status'] });
  };

  const callNextMutation = useMutation({
    mutationFn: () => queueApi.callNextQueueTicket(),
    onSuccess: () => {
      setActionError(null);
      invalidateSnapshot();
    },
    onError: (error: unknown) => setActionError(mapQueueActionError(error)),
  });

  const startMutation = useMutation({
    mutationFn: (queueTicketId: string) => queueApi.startQueueTicket(queueTicketId),
    onSuccess: () => {
      setActionError(null);
      invalidateSnapshot();
    },
    onError: (error: unknown) => setActionError(mapQueueActionError(error)),
  });

  const completeMutation = useMutation({
    mutationFn: (queueTicketId: string) => queueApi.completeQueueTicket(queueTicketId),
    onSuccess: () => {
      setActionError(null);
      invalidateSnapshot();
    },
    onError: (error: unknown) => setActionError(mapQueueActionError(error)),
  });

  const statusMutation = useMutation({
    mutationFn: (state: DoctorOperationalState) =>
      queueApi.setDoctorOperationalStatus(doctorId ?? '', { state }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({
        queryKey: ['queue-tickets', 'doctor-status', doctorId],
      });
    },
    onError: (error: unknown) => setActionError(mapQueueActionError(error)),
  });

  usePageMeta('Hàng đợi được phân công', 'Hàng đợi lượt khám của bác sĩ');

  if (!doctorId || !branchId) {
    return (
      <ErrorState
        title="Tài khoản chưa được gán cơ sở/bác sĩ"
        onRetry={() => {
          setActionError(null);
        }}
      />
    );
  }

  const allTickets = ticketsQuery.data?.items ?? [];
  const { waiting, active, completed, next } = splitDoctorQueue(allTickets);
  const patients = patientsQuery.data?.items ?? [];
  const rooms = roomsQuery.data?.items ?? [];
  const doctorStatus = statusQuery.data?.data;
  const currentState: DoctorOperationalState = doctorStatus?.state ?? 'AVAILABLE';
  const roomName =
    rooms.find((room) => room.roomId === doctorStatus?.roomId)?.roomCode ??
    doctorStatus?.roomId ??
    '—';

  const patientName = (patientId: string) => {
    const found = patients.find((p) => p.id === patientId);
    return found ? maskPatientName(found.fullName) : fallbackPatientName(patientId);
  };

  const onCallNext = () => {
    if (!window.confirm('Gọi lượt tiếp theo?')) return;
    callNextMutation.mutate();
  };
  const onStart = (ticket: QueueTicket) => {
    if (!window.confirm(`Bắt đầu khám lượt ${ticket.ticketCode}?`)) return;
    startMutation.mutate(ticket.queueTicketId);
  };
  const onComplete = (ticket: QueueTicket) => {
    if (!window.confirm(`Hoàn tất lượt ${ticket.ticketCode}?`)) return;
    completeMutation.mutate(ticket.queueTicketId);
  };
  const onToggleStatus = () => {
    const nextState: DoctorOperationalState = currentState === 'AVAILABLE' ? 'ON_BREAK' : 'AVAILABLE';
    if (!window.confirm(`Chuyển trạng thái sang ${STATE_LABEL[nextState]}?`)) return;
    statusMutation.mutate(nextState);
  };

  const inProgress = active.find((ticket) => ticket.status === 'IN_PROGRESS');
  const called = active.find((ticket) => ticket.status === 'CALLED');
  const isBusy =
    callNextMutation.isPending ||
    startMutation.isPending ||
    completeMutation.isPending ||
    statusMutation.isPending;

  const priorityBadge = (ticket: QueueTicket) => {
    const score = ticket.priorityScore ?? 0;
    const tone = score >= 300 ? 'success' : score >= 200 ? 'warning' : 'info';
    return <StatusBadge label={priorityLabel(score, ticket.source)} tone={tone} />;
  };

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Bác sĩ'}
      pageTitle="Hàng đợi được phân công"
      navItems={getNavItemsForRole(user, '/doctor/queue')}
      user={user}
      onLogout={logout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <PageHeader
        title="Hàng đợi của bác sĩ"
        subtitle="Chỉ hiển thị Queue Ticket được phân công cho bạn"
        breadcrumbs={[
          { label: 'Doctor Workspace' },
          { label: 'Hàng đợi được phân công' },
        ]}
      />

      {actionError && (
        <div className="dqb__error" data-testid="queue-action-error">
          <Alert tone="danger" title="Không thể thực hiện">
            {actionError}
          </Alert>
        </div>
      )}

      <section className="dqb__status" data-testid="doctor-status-panel">
        <div>
          <span className="dqb__label">TRẠNG THÁI LÀM VIỆC</span>
          <strong>{user?.fullName ?? 'Bác sĩ'}</strong>
        </div>
        <StatusBadge
          label={STATE_LABEL[currentState]}
          tone={STATE_TONE[currentState]}
        />
        <span className="dqb__room">Phòng {roomName}</span>
        {canManageStatus && (
          <Button variant="outline" onClick={onToggleStatus} disabled={isBusy}>
            {currentState === 'AVAILABLE' ? 'Tạm dừng nhận' : 'Tiếp nhận'}
          </Button>
        )}
      </section>

      {ticketsQuery.isLoading ? (
        <div className="dqb__loading">
          <Skeleton height={120} />
          <Skeleton height={280} />
        </div>
      ) : ticketsQuery.isError ? (
        <ErrorState
          title="Không thể tải hàng đợi"
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['queue-tickets'] })}
        />
      ) : allTickets.length === 0 ? (
        <EmptyState title="Chưa có lượt khám được phân công" />
      ) : (
        <div className="dqb__grid">
          <section className="dqb__next" data-testid="next-ticket-card">
            <div className="dqb__next-head">
              <h3>Lượt tiếp theo</h3>
              <span>Thuật toán ưu tiên hàng đợi</span>
            </div>
            {next ? (
              <div className="dqb__next-body">
                <div className="dqb__next-code-row">
                  <span className="dqb__next-code">{next.ticketCode}</span>
                  <StatusBadge label={STATUS_LABEL[next.status]} tone="warning" />
                </div>
                <h4>{patientName(next.patientId)}</h4>
                <div className="dqb__next-meta">
                  <span>Đến lúc {formatCheckInTime(next.checkedInAt)}</span>
                </div>
                <div className="dqb__next-priority">{priorityBadge(next)}</div>
                <div className="dqb__next-actions">
                  {canCall && (
                    <Button variant="primary" onClick={onCallNext} disabled={isBusy}>
                      Gọi bệnh nhân
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <EmptyState title="Không có lượt chờ" />
            )}
          </section>

          <section className="dqb__table-card" data-testid="assigned-queue-table-card">
            <div className="dqb__table-head">
              <h3>
                Danh sách được phân công{' '}
                <span className="dqb__count">{allTickets.length} phiếu</span>
              </h3>
              <span className="dqb__auto">Tự động làm mới</span>
            </div>
            <div className="dqb__table-wrap">
              <table data-testid="assigned-queue-table">
                <thead>
                  <tr>
                    <th>Số phiếu</th>
                    <th>Bệnh nhân</th>
                    <th>Check-in</th>
                    <th>Ưu tiên</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {allTickets.map((ticket) => (
                    <tr
                      key={ticket.queueTicketId}
                      data-testid={`queue-row-${ticket.queueTicketId}`}
                      className={next?.queueTicketId === ticket.queueTicketId ? 'dqb__row--next' : ''}
                    >
                      <td className="dqb__ticket-code">{ticket.ticketCode}</td>
                      <td>{patientName(ticket.patientId)}</td>
                      <td>{formatCheckInTime(ticket.checkedInAt)}</td>
                      <td>{priorityBadge(ticket)}</td>
                      <td className="dqb__row-actions">
                        <StatusBadge label={STATUS_LABEL[ticket.status]} tone="neutral" />
                        {ticket.status === 'CALLED' && canStart && (
                          <Button variant="outline" onClick={() => onStart(ticket)} disabled={isBusy}>
                            Bắt đầu khám
                          </Button>
                        )}
                        {ticket.status === 'IN_PROGRESS' && canComplete && (
                          <Button variant="outline" onClick={() => onComplete(ticket)} disabled={isBusy}>
                            Hoàn tất
                          </Button>
                        )}
                        {ticket.status === 'COMPLETED' && (
                          <span className="dqb__done">Đã xong</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="dqb__note" data-testid="queue-algorithm-spec">
              Logic sắp xếp: Call-next do backend chọn theo priority_score DESC, checked_in_at ASC,
              ticket_number ASC.
            </div>
          </section>
        </div>
      )}
    </StaffShell>
  );
}
