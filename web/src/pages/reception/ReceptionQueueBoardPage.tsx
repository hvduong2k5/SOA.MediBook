import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import { patientsApi } from '@/api/endpoints/patients';
import { queueApi } from '@/api/endpoints/queue';
import { ApiError } from '@/api/errors';
import type {
  Doctor,
  DoctorOperationalState,
  PatientProfile,
  QueueTicket,
  Room,
} from '@/api/types';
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
import { usePageMeta } from '@/lib/seo';
import {
  buildQueueBoardCsv,
  downloadQueueBoardCsv,
} from '@/pages/reception/queueBoardCsv';
import {
  fallbackPatientName,
  formatCheckInTime,
  mergeQueueOrdered,
  priorityLabel,
  splitQueueLanes,
  todayYmd,
} from '@/pages/reception/queueBoardModel';
import './ReceptionQueueBoardPage.css';

const LANE_STATUSES = ['WAITING', 'LATE', 'CALLED', 'IN_PROGRESS'] as const;
const PAGE_SIZE = 100;

const OPERATIONAL_STATE_LABEL: Record<DoctorOperationalState, string> = {
  AVAILABLE: 'Đang nhận bệnh',
  BUSY: 'Đang khám',
  ON_BREAK: 'Tạm nghỉ',
  OFFLINE: 'Ngoài ca',
};

const OPERATIONAL_STATE_TONE: Record<
  DoctorOperationalState,
  'success' | 'info' | 'warning' | 'neutral'
> = {
  AVAILABLE: 'success',
  BUSY: 'info',
  ON_BREAK: 'warning',
  OFFLINE: 'neutral',
};

const QUEUE_STATUS_LABEL: Record<string, string> = {
  WAITING: 'Đang chờ',
  LATE: 'Đến trễ',
  CALLED: 'Đã gọi',
  IN_PROGRESS: 'Đang khám',
  COMPLETED: 'Đã hoàn tất',
  NO_SHOW: 'Không đến',
  CANCELLED: 'Đã huỷ',
  TRANSFERRED: 'Đã chuyển',
};

interface LaneConfig {
  key: 'unassigned' | 'assigned' | 'inRoom';
  title: string;
  subtitle: string;
  emptyTitle: string;
}

const LANES: LaneConfig[] = [
  {
    key: 'unassigned',
    title: 'Chờ phân công',
    subtitle: 'Chưa có phòng',
    emptyTitle: 'Không có phiếu chờ phân công',
  },
  {
    key: 'assigned',
    title: 'Đã phân công',
    subtitle: 'Chờ trước phòng',
    emptyTitle: 'Không có phiếu đã phân công',
  },
  {
    key: 'inRoom',
    title: 'Đang khám',
    subtitle: 'Trong phòng khám',
    emptyTitle: 'Không có bệnh nhân đang khám',
  },
];

export function ReceptionQueueBoardPage() {
  usePageMeta(
    'Bảng hàng đợi & điều phối',
    'Lễ tân theo dõi hàng đợi theo cơ sở, điều phối bệnh nhân vào bác sĩ/phòng và cập nhật realtime.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);

  const branchId = user?.branchId ?? null;
  const date = todayYmd();

  const laneQueries = useQueries({
    queries: LANE_STATUSES.map((status) => ({
      queryKey: ['queue-tickets', 'lane', status, branchId, date],
      queryFn: () =>
        queueApi.listQueueTickets({
          branchId: branchId ?? undefined,
          date,
          status,
          page: 1,
          pageSize: PAGE_SIZE,
        }),
      enabled: Boolean(branchId),
      staleTime: 30_000,
    })),
  });

  const completedQuery = useQuery({
    queryKey: ['queue-tickets', 'count', 'COMPLETED', branchId, date],
    queryFn: () =>
      queueApi.listQueueTickets({
        branchId: branchId ?? undefined,
        date,
        status: 'COMPLETED',
        page: 1,
        pageSize: 1,
      }),
    enabled: Boolean(branchId),
    staleTime: 30_000,
  });

  const patientsQuery = useQuery({
    queryKey: ['queue-tickets', 'patients', branchId],
    queryFn: () =>
      patientsApi.listPatients({ branchId: branchId ?? undefined, page: 1, pageSize: PAGE_SIZE }),
    enabled: Boolean(branchId),
    staleTime: 60_000,
  });

  const doctorsQuery = useQuery({
    queryKey: ['queue-tickets', 'doctors', branchId],
    queryFn: () => catalogApi.listDoctors({ branchId: branchId ?? undefined, pageSize: PAGE_SIZE }),
    enabled: Boolean(branchId),
    staleTime: 60_000,
  });

  const roomsQuery = useQuery({
    queryKey: ['queue-tickets', 'rooms', branchId],
    queryFn: () => catalogApi.listRooms({ branchId: branchId ?? undefined }),
    enabled: Boolean(branchId),
    staleTime: 60_000,
  });

  const doctors = doctorsQuery.data?.items ?? [];

  const doctorStatusQueries = useQueries({
    queries: doctors.map((doctor) => ({
      queryKey: ['queue-tickets', 'doctor-status', doctor.id],
      queryFn: () => queueApi.getDoctorOperationalStatus(doctor.id),
      staleTime: 30_000,
      retry: false,
    })),
  });

  const patientsById = useMemo(() => {
    const map = new Map<string, PatientProfile>();
    for (const patient of patientsQuery.data?.items ?? []) map.set(patient.id, patient);
    return map;
  }, [patientsQuery.data]);

  const doctorsById = useMemo(() => {
    const map = new Map<string, Doctor>();
    for (const doctor of doctors) map.set(doctor.id, doctor);
    return map;
  }, [doctors]);

  const roomsById = useMemo(() => {
    const map = new Map<string, Room>();
    for (const room of roomsQuery.data?.items ?? []) map.set(room.roomId, room);
    return map;
  }, [roomsQuery.data]);

  const doctorStatusById = useMemo(() => {
    const map = new Map<string, DoctorOperationalState>();
    doctors.forEach((doctor, index) => {
      const state = doctorStatusQueries[index]?.data?.data.state;
      if (state) map.set(doctor.id, state);
    });
    return map;
  }, [doctors, doctorStatusQueries]);

  const waitingQuery = laneQueries[0];
  const lateQuery = laneQueries[1];
  const calledQuery = laneQueries[2];
  const inProgressQuery = laneQueries[3];

  const mergedWaiting = useMemo(
    () =>
      mergeQueueOrdered([
        waitingQuery?.data?.items ?? [],
        lateQuery?.data?.items ?? [],
      ]),
    [waitingQuery?.data, lateQuery?.data],
  );

  const lanes = useMemo(
    () =>
      splitQueueLanes(
        mergedWaiting,
        calledQuery?.data?.items ?? [],
        inProgressQuery?.data?.items ?? [],
      ),
    [mergedWaiting, calledQuery?.data, inProgressQuery?.data],
  );

  const totalByStatus = {
    WAITING: waitingQuery?.data?.total ?? 0,
    LATE: lateQuery?.data?.total ?? 0,
    CALLED: calledQuery?.data?.total ?? 0,
    IN_PROGRESS: inProgressQuery?.data?.total ?? 0,
  };

  const isBoardLoading = laneQueries.some((query) => query.isLoading);
  const boardErrorQuery = laneQueries.find((query) => query.isError);

  const doctorsReady = doctors.filter(
    (doctor) => doctorStatusById.get(doctor.id) === 'AVAILABLE',
  ).length;

  const selectedTicket = selectedTicketId
    ? [...lanes.unassigned, ...lanes.assigned, ...lanes.inRoom].find(
        (ticket) => ticket.queueTicketId === selectedTicketId,
      ) ?? null
    : null;

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const patientName = (patientId: string) =>
    patientsById.get(patientId)?.fullName ?? fallbackPatientName(patientId);

  const doctorLabel = (doctorId?: string) => {
    if (!doctorId) return 'Chưa phân công';
    return doctorsById.get(doctorId)?.fullName ?? `BS • ${doctorId.slice(0, 6)}`;
  };

  const roomLabel = (roomId?: string | null) => {
    if (!roomId) return null;
    const room = roomsById.get(roomId);
    return room?.roomCode ?? room?.roomName ?? `Phòng • ${roomId.slice(0, 6)}`;
  };

  const lookupWarning = patientsQuery.isError || doctorsQuery.isError || roomsQuery.isError;

  const boardItems = [...lanes.unassigned, ...lanes.assigned, ...lanes.inRoom];

  const handleExportCsv = () => {
    const rows = boardItems.map((ticket) => ({
      ticketCode: ticket.ticketCode,
      patientName: patientName(ticket.patientId),
      patientCode: patientsById.get(ticket.patientId)?.patientCode ?? '',
      doctorName: ticket.doctorId ? doctorLabel(ticket.doctorId) : '',
      roomName: roomLabel(ticket.roomId) ?? '',
      checkedInAt: formatCheckInTime(ticket.checkedInAt),
      priorityScore: ticket.priorityScore ?? 0,
      priorityLabel: priorityLabel(ticket.priorityScore ?? 0, ticket.source),
      status: QUEUE_STATUS_LABEL[ticket.status] ?? ticket.status,
    }));
    const branchPart = branchId ? branchId.slice(0, 8) : 'co-so';
    downloadQueueBoardCsv(
      `hang-doi-${branchPart}-${date}.csv`,
      buildQueueBoardCsv(rows),
    );
  };

  const renderTicketCard = (ticket: QueueTicket) => {
    const room = roomLabel(ticket.roomId);
    const assignment = ticket.doctorId
      ? [doctorLabel(ticket.doctorId), room].filter(Boolean).join(' • ')
      : room;

    return (
      <article key={ticket.queueTicketId} className="queue-board__card">
        <button
          type="button"
          className="queue-board__card-main"
          onClick={() => setSelectedTicketId(ticket.queueTicketId)}
          aria-label={`Xem chi tiết lượt ${ticket.ticketCode} của ${patientName(ticket.patientId)}`}
        >
          <span className="queue-board__card-head">
            <span className="queue-board__code" data-testid="queue-board-ticket-code">
              {ticket.ticketCode}
            </span>
            <span
              className={`queue-board__priority queue-board__priority--${
                ticket.priorityScore === 300
                  ? 'on-time'
                  : ticket.priorityScore === 200
                    ? 'late'
                    : ticket.priorityScore === 100
                      ? 'walk-in'
                      : 'custom'
              }`}
            >
              {priorityLabel(ticket.priorityScore ?? 0, ticket.source)}
            </span>
          </span>
          <span className="queue-board__patient">{patientName(ticket.patientId)}</span>
          <span className="queue-board__card-foot">
            <span className="queue-board__time">
              {formatCheckInTime(ticket.checkedInAt)} • Lượt khám
            </span>
            {assignment && <span className="queue-board__assignment">{assignment}</span>}
          </span>
        </button>
      </article>
    );
  };

  const renderLane = (lane: LaneConfig, items: QueueTicket[], query: typeof waitingQuery) => {
    const loading = query?.isLoading ?? false;
    const error = query?.isError ?? false;

    return (
      <section key={lane.key} className="queue-board__lane" aria-label={lane.title}>
        <header className="queue-board__lane-head">
          <div className="queue-board__lane-title">
            <h2>{lane.title}</h2>
            <span className="queue-board__lane-count">{loading ? '—' : items.length}</span>
          </div>
          <span className="queue-board__lane-subtitle">{lane.subtitle}</span>
        </header>

        <div className="queue-board__lane-body">
          {loading && (
            <div className="queue-board__skeletons" aria-hidden="true">
              <Skeleton height={84} />
              <Skeleton height={84} />
            </div>
          )}
          {!loading && error && (
            <ErrorState
              title="Không tải được lane"
              description="Không thể tải danh sách lượt khám. Vui lòng thử lại."
              onRetry={() => void query?.refetch()}
            />
          )}
          {!loading && !error && items.length === 0 && <EmptyState title={lane.emptyTitle} />}
          {!loading && !error && items.length > 0 && (
            <div className="queue-board__cards">{items.map(renderTicketCard)}</div>
          )}
        </div>
      </section>
    );
  };

  const metricValue = (loading: boolean, error: boolean, value: number) => {
    if (loading) return <Skeleton width={48} height={28} />;
    if (error) return '—';
    return value;
  };

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Quầy tiếp đón'}
      pageTitle="Bảng hàng đợi & điều phối"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={<RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />}
    >
      <PageHeader
        title="Bảng hàng đợi"
        subtitle="Theo dõi theo cơ sở • Thứ tự do Scheduling & Queue Service quyết định"
        breadcrumbs={[
          { label: 'Tiếp nhận', href: '/reception/checkin' },
          { label: 'Bảng hàng đợi & điều phối' },
        ]}
        actions={
          branchId ? (
            <Button
              variant="outline"
              onClick={handleExportCsv}
              disabled={boardItems.length === 0}
            >
              Xuất danh sách
            </Button>
          ) : undefined
        }
      />

      {!branchId && user && (
        <ErrorState
          title="Tài khoản chưa được gán cơ sở"
          description="Liên hệ quản trị viên để được gán cơ sở trước khi điều phối hàng đợi."
        />
      )}

      {branchId && lookupWarning && (
        <Alert tone="warning" title="Thiếu danh mục tra cứu">
          Không tải được danh sách bệnh nhân/bác sĩ/phòng. Tên bệnh nhân có thể hiển thị dạng mã.
        </Alert>
      )}

      {branchId && (
        <>
          <section className="queue-board__metrics" aria-label="Số liệu hàng đợi">
            <article className="queue-board__metric">
              <span className="queue-board__metric-label">Đang chờ</span>
              <div className="queue-board__metric-row">
                <span className="queue-board__metric-value" data-testid="metric-waiting">
                  {metricValue(
                    isBoardLoading,
                    Boolean(boardErrorQuery),
                    totalByStatus.WAITING + totalByStatus.LATE,
                  )}
                </span>
                <span className="queue-board__metric-tag queue-board__metric-tag--warning">
                  Toàn cơ sở
                </span>
              </div>
            </article>
            <article className="queue-board__metric">
              <span className="queue-board__metric-label">Đang khám</span>
              <div className="queue-board__metric-row">
                <span className="queue-board__metric-value" data-testid="metric-in-progress">
                  {metricValue(
                    isBoardLoading,
                    Boolean(boardErrorQuery),
                    totalByStatus.CALLED + totalByStatus.IN_PROGRESS,
                  )}
                </span>
                <span className="queue-board__metric-tag queue-board__metric-tag--info">
                  Được phân công
                </span>
              </div>
            </article>
            <article className="queue-board__metric">
              <span className="queue-board__metric-label">Đã hoàn tất</span>
              <div className="queue-board__metric-row">
                <span className="queue-board__metric-value" data-testid="metric-completed">
                  {metricValue(
                    completedQuery.isLoading,
                    completedQuery.isError,
                    completedQuery.data?.total ?? 0,
                  )}
                </span>
                <span className="queue-board__metric-tag queue-board__metric-tag--success">
                  Hôm nay
                </span>
              </div>
            </article>
            <article className="queue-board__metric">
              <span className="queue-board__metric-label">Bác sĩ sẵn sàng</span>
              <div className="queue-board__metric-row">
                <span className="queue-board__metric-value" data-testid="metric-doctors-ready">
                  {metricValue(
                    doctorsQuery.isLoading ||
                      doctorStatusQueries.some((query) => query.isLoading),
                    doctorsQuery.isError,
                    doctorsReady,
                  )}
                </span>
                <span className="queue-board__metric-tag queue-board__metric-tag--teal">
                  Trong ca hiện tại
                </span>
              </div>
            </article>
          </section>

          {boardErrorQuery && (
            <ErrorState
              title="Không tải được bảng hàng đợi"
              description="Danh sách lượt khám chưa sẵn sàng. Vui lòng thử lại."
              onRetry={() => {
                for (const query of laneQueries) void query.refetch();
              }}
            />
          )}

          {!boardErrorQuery && (
            <section className="queue-board__lanes" aria-label="Bảng hàng đợi theo trạng thái">
              {renderLane(LANES[0]!, lanes.unassigned, waitingQuery)}
              {renderLane(LANES[1]!, lanes.assigned, waitingQuery)}
              {renderLane(LANES[2]!, lanes.inRoom, calledQuery)}
            </section>
          )}

          {LANE_STATUSES.some(
            (status, index) =>
              (laneQueries[index]?.data?.total ?? 0) >
              (laneQueries[index]?.data?.items.length ?? 0),
          ) && (
            <p className="queue-board__truncated">
              Một số lane đang hiển thị tối đa {PAGE_SIZE} phiếu/trạng thái. Dùng bộ lọc trạng thái
              để xem phần còn lại.
            </p>
          )}

          <section className="queue-board__doctors" aria-label="Trạng thái bác sĩ">
            <header className="queue-board__doctors-head">
              <h2>Trạng thái bác sĩ</h2>
              <span>Trong ca hiện tại • chỉ đọc</span>
            </header>
            {doctorsQuery.isLoading ? (
              <div className="queue-board__doctor-empty">
                <Skeleton height={28} />
              </div>
            ) : doctors.length === 0 ? (
              <p className="queue-board__doctor-empty">Chưa có bác sĩ đang hoạt động trong cơ sở.</p>
            ) : (
              <ul className="queue-board__doctor-list">
                {doctors.map((doctor, index) => {
                  const query = doctorStatusQueries[index];
                  const state = doctorStatusById.get(doctor.id);
                  const statusError =
                    query?.isError &&
                    query.error instanceof ApiError &&
                    query.error.status === 404;
                  return (
                    <li key={doctor.id} className="queue-board__doctor-chip">
                      <span className="queue-board__doctor-name">{doctor.fullName}</span>
                      {state ? (
                        <StatusBadge
                          label={OPERATIONAL_STATE_LABEL[state]}
                          tone={OPERATIONAL_STATE_TONE[state]}
                        />
                      ) : statusError ? (
                        <StatusBadge label="Chưa khởi tạo" tone="neutral" />
                      ) : (
                        <Skeleton width={96} height={20} />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <footer className="queue-board__footer">
            <div className="queue-board__footer-info">
              <strong>Realtime</strong>
              <span>•</span>
              <span>Live updates</span>
              <span>•</span>
              <span>Snapshot được tải lại khi reconnect</span>
              <span>•</span>
              <span>Permission scope: BRANCH</span>
            </div>
          </footer>

          <Modal
            open={Boolean(selectedTicket)}
            title={selectedTicket ? `Lượt khám ${selectedTicket.ticketCode}` : 'Chi tiết lượt khám'}
            onClose={() => setSelectedTicketId(null)}
            footer={
              <Button variant="ghost" onClick={() => setSelectedTicketId(null)}>
                Đóng
              </Button>
            }
          >
            {selectedTicket && (
              <dl className="queue-board__detail">
                <div>
                  <dt>Bệnh nhân</dt>
                  <dd>{patientName(selectedTicket.patientId)}</dd>
                </div>
                <div>
                  <dt>Mã bệnh nhân</dt>
                  <dd>{patientsById.get(selectedTicket.patientId)?.patientCode ?? '—'}</dd>
                </div>
                <div>
                  <dt>Ưu tiên</dt>
                  <dd>
                    {priorityLabel(selectedTicket.priorityScore ?? 0, selectedTicket.source)}
                  </dd>
                </div>
                <div>
                  <dt>Check-in</dt>
                  <dd>{formatCheckInTime(selectedTicket.checkedInAt)}</dd>
                </div>
                <div>
                  <dt>Bác sĩ</dt>
                  <dd>{doctorLabel(selectedTicket.doctorId)}</dd>
                </div>
                <div>
                  <dt>Phòng</dt>
                  <dd>{roomLabel(selectedTicket.roomId) ?? 'Chưa phân phòng'}</dd>
                </div>
                <div>
                  <dt>Trạng thái</dt>
                  <dd>{QUEUE_STATUS_LABEL[selectedTicket.status] ?? selectedTicket.status}</dd>
                </div>
              </dl>
            )}
          </Modal>
        </>
      )}
    </StaffShell>
  );
}
