import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import { clinicalApi } from '@/api/endpoints/clinical';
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
  QueueTicketCard,
  RealtimeConnectionBadge,
  Skeleton,
  StaffShell,
  StatCard,
  StatusBadge,
} from '@/components';
import { generateUuid } from '@/lib/correlation';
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
  const navigate = useNavigate();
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
    queryFn: () => catalogApi.listRooms({ branchId: branchId ?? undefined }),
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
    // Starting an exam moves the ticket to IN_PROGRESS, then creates the clinical
    // encounter from that ticket (Clinical requires the verified queueTicketId)
    // and opens the encounter workspace. An already IN_PROGRESS ticket skips the
    // start call so a failed encounter creation can be retried from the row.
    mutationFn: async (ticket: QueueTicket) => {
      if (ticket.status !== 'IN_PROGRESS') {
        await queueApi.startQueueTicket(ticket.queueTicketId);
      } else {
        // Reopen the exact visit. Only retry creation if the initial start was interrupted.
        for (let page = 1; ; page++) {
          const visits = await clinicalApi.listEncounters({
            doctorId: ticket.doctorId ?? doctorId ?? undefined,
            patientId: ticket.patientId, page, pageSize: 50,
          });
          const existing = visits.items.find((visit) => visit.queueTicketId === ticket.queueTicketId);
          if (existing) return existing;
          if (!visits.items.length || page * (visits.pageSize || 50) >= visits.total) break;
        }
      }
      return clinicalApi.createEncounter(
        {
          // Contract EncounterCreateRequest has no appointmentId
          // (additionalProperties: false) — sending it made Clinical 422
          // "property appointmentId should not exist" and blocked the exam flow.
          patientId: ticket.patientId,
          doctorId: ticket.doctorId ?? doctorId ?? undefined,
          branchId: ticket.branchId ?? branchId ?? undefined,
          queueTicketId: ticket.queueTicketId,
          chiefComplaint: 'Khám trực tiếp tại phòng khám',
        },
        generateUuid(),
      );
    },
    onSuccess: (created) => {
      setActionError(null);
      invalidateSnapshot();
      void queryClient.invalidateQueries({ queryKey: ['clinical', 'encounters', 'assigned'] });
      navigate(`/doctor/encounters/${created.id}`);
    },
    onError: (error: unknown) => {
      setActionError(mapQueueActionError(error));
      invalidateSnapshot();
    },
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
  const calledTicket = allTickets.find((ticket) => ticket.status === 'CALLED') ?? null;
  const calledCount = allTickets.filter((ticket) => ticket.status === 'CALLED').length;
  const inProgressCount = allTickets.filter((ticket) => ticket.status === 'IN_PROGRESS').length;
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

  const patientCode = (patientId: string) => {
    const found = patients.find((p) => p.id === patientId);
    return found ? found.patientCode : `BN • ${patientId.slice(0, 6)}`;
  };

  const ticketRoomName = (ticket: QueueTicket) =>
    rooms.find((room) => room.roomId === ticket.roomId)?.roomCode ?? ticket.roomName ?? roomName;

  const onCallNext = () => {
    if (!window.confirm('Gọi lượt tiếp theo?')) return;
    callNextMutation.mutate();
  };
  const onStart = (ticket: QueueTicket) => {
    const prompt =
      ticket.status === 'IN_PROGRESS'
        ? `Tạo hồ sơ khám cho lượt ${ticket.ticketCode}?`
        : `Bắt đầu khám lượt ${ticket.ticketCode}?`;
    if (!window.confirm(prompt)) return;
    startMutation.mutate(ticket);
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

  const statsSection = (
    <section className="dqb__stats" data-testid="doctor-queue-stats" aria-label="Tổng quan hàng đợi">
      <StatCard
        label="Sẵn sàng"
        value={waiting.length}
        detail="Lượt đang chờ gọi"
        href="#doctor-assigned-list"
        testId="queue-stat-ready"
      />
      <StatCard
        label="Lượt tiếp theo"
        value={next ? 1 : 0}
        detail={next ? `${next.ticketCode} • ${patientName(next.patientId)}` : 'Chưa có lượt chờ'}
        href="#doctor-next-ticket"
        testId="queue-stat-next"
      />
      <StatCard
        label="Đang khám"
        value={active.length}
        detail={`Đã gọi ${calledCount} • Đang khám ${inProgressCount}`}
        href="#doctor-assigned-list"
        testId="queue-stat-active"
      />
      <StatCard
        label="Đã hoàn tất"
        value={completed.length}
        detail="Lượt đã kết thúc hôm nay"
        href="#doctor-assigned-list"
        testId="queue-stat-completed"
      />
    </section>
  );

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Bác sĩ'}
      pageTitle="Hàng đợi được phân công"
      navItems={user ? getNavItemsForRole(user, '/doctor/queue') : []}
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
        actions={
          <div className="dqb__work-status" data-testid="doctor-status-panel">
            <div className="dqb__work-status-text">
              <span className="dqb__label">Trạng thái làm việc</span>
              <span className="dqb__room">Phòng {roomName}</span>
            </div>
            <StatusBadge label={STATE_LABEL[currentState]} tone={STATE_TONE[currentState]} />
            <span
              aria-hidden="true"
              className={`dqb__switch${currentState === 'AVAILABLE' ? ' dqb__switch--on' : ''}`}
            >
              <span className="dqb__switch-knob" />
            </span>
            {canManageStatus && (
              <Button
                variant="outline"
                onClick={onToggleStatus}
                disabled={isBusy}
                aria-pressed={currentState === 'AVAILABLE'}
              >
                {currentState === 'AVAILABLE' ? 'Tạm dừng nhận' : 'Tiếp nhận'}
              </Button>
            )}
          </div>
        }
      />

      {actionError && (
        <div className="dqb__error" data-testid="queue-action-error">
          <Alert tone="danger" title="Không thể thực hiện">
            {actionError}
          </Alert>
        </div>
      )}

      {ticketsQuery.isLoading ? (
        <div className="dqb__loading">
          <Skeleton height={112} />
          <Skeleton height={120} />
          <Skeleton height={280} />
        </div>
      ) : ticketsQuery.isError ? (
        <ErrorState
          title="Không thể tải hàng đợi"
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['queue-tickets'] })}
        />
      ) : allTickets.length === 0 ? (
        <>
          {statsSection}
          <EmptyState title="Chưa có lượt khám được phân công" />
        </>
      ) : (
        <>
          {statsSection}

        <div className="dqb__grid">
          <section className="dqb__next" data-testid="next-ticket-card" id="doctor-next-ticket">
            <div className="dqb__next-head">
              <h3>Lượt tiếp theo</h3>
              <span>Do Scheduling sắp xếp</span>
            </div>
            {next ? (
              <div className="dqb__next-body">
                <QueueTicketCard
                  ticketNumber={next.ticketCode}
                  statusLabel={STATUS_LABEL[next.status] ?? next.status}
                  statusTone="warning"
                  position={next.position}
                  estimatedWaitMinutes={next.estimatedWaitMinutes}
                  roomName={`Phòng ${ticketRoomName(next)}`}
                  doctorName={user?.fullName}
                  priorityLabel={priorityLabel(next.priorityScore ?? 0, next.source)}
                  patientName={patientName(next.patientId)}
                  patientCode={patientCode(next.patientId)}
                  checkedInAtLabel={formatCheckInTime(next.checkedInAt)}
                />
              </div>
            ) : (
              <div className="dqb__next-body">
                <EmptyState title="Không có lượt chờ" />
              </div>
            )}
            {((canCall && next) || (canStart && calledTicket)) && (
              <div className="dqb__next-actions">
                {canCall && next && (
                  <Button variant="primary" onClick={onCallNext} disabled={isBusy}>
                    Gọi lượt tiếp theo
                  </Button>
                )}
                {canStart && calledTicket && (
                  <Button variant="secondary" onClick={() => onStart(calledTicket)} disabled={isBusy}>
                    Bắt đầu khám
                  </Button>
                )}
              </div>
            )}
          </section>

          <section className="dqb__table-card" data-testid="assigned-queue-table-card" id="doctor-assigned-list">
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
                    <th>Thao tác</th>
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
                      <td>
                        <StatusBadge label={STATUS_LABEL[ticket.status] ?? ticket.status} tone="neutral" />
                      </td>
                      <td className="dqb__row-actions">
                        {ticket.status === 'CALLED' && canStart && (
                          <Button variant="outline" onClick={() => onStart(ticket)} disabled={isBusy}>
                            Bắt đầu khám
                          </Button>
                        )}
                        {ticket.status === 'IN_PROGRESS' && canStart && (
                          <Button variant="outline" onClick={() => onStart(ticket)} disabled={isBusy}>
                            Vào khám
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
              Hệ thống xếp lượt theo mức ưu tiên, thời điểm tiếp nhận và số phiếu.
            </div>
          </section>
        </div>
        </>
      )}
    </StaffShell>
  );
}
