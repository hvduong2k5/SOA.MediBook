import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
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
  AuditReasonField,
  Button,
  ConfirmModal,
  DatePicker,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  PageHeader,
  QueueTicketCard,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatCard,
  StatusBadge,
  type BadgeTone,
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
  key: 'waiting' | 'called' | 'inProgress';
  title: string;
  subtitle: string;
  emptyTitle: string;
}

const LANES: LaneConfig[] = [
  {
    key: 'waiting',
    title: 'Đang chờ',
    subtitle: 'WAITING • Chưa gọi khám',
    emptyTitle: 'Không có phiếu đang chờ',
  },
  {
    key: 'called',
    title: 'Đã gọi',
    subtitle: 'CALLED • Đã phân công',
    emptyTitle: 'Không có phiếu đã gọi',
  },
  {
    key: 'inProgress',
    title: 'Đang khám',
    subtitle: 'IN_PROGRESS • Trong phòng khám',
    emptyTitle: 'Không có bệnh nhân đang khám',
  },
];

const QUEUE_STATUS_TONE: Record<string, BadgeTone> = {
  WAITING: 'warning',
  LATE: 'warning',
  CALLED: 'info',
  IN_PROGRESS: 'success',
};

type ActionMode = 'detail' | 'dispatch' | 'transfer';

const ACTION_TITLE: Record<ActionMode, string> = {
  detail: 'Chi tiết lượt khám',
  dispatch: 'Điều phối bệnh nhân',
  transfer: 'Chuyển bác sĩ',
};

function isWaitingStatus(ticket: QueueTicket): boolean {
  return ticket.status === 'WAITING' || ticket.status === 'LATE';
}

export function ReceptionQueueBoardPage() {
  usePageMeta(
    'Bảng hàng đợi & điều phối',
    'Lễ tân theo dõi hàng đợi theo cơ sở, điều phối bệnh nhân vào bác sĩ/phòng và cập nhật realtime.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [actionMode, setActionMode] = useState<ActionMode>('detail');
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [targetDoctorId, setTargetDoctorId] = useState('');
  const [targetRoomId, setTargetRoomId] = useState('');
  const [reason, setReason] = useState('');
  const [priorityScore, setPriorityScore] = useState('300');
  const [visitDate, setVisitDate] = useState(todayYmd());
  const [doctorFilterId, setDoctorFilterId] = useState('');
  const [roomFilterId, setRoomFilterId] = useState('');
  const [priorityTicketId, setPriorityTicketId] = useState<string | null>(null);
  const [priorityError, setPriorityError] = useState<string | null>(null);
  const [priorityFieldErrors, setPriorityFieldErrors] = useState<Record<string, string>>({});

  const canDispatch = user?.permissions.includes('queue.dispatch') ?? false;
  const canTransfer = user?.permissions.includes('queue.transfer') ?? false;
  const canReprioritize = user?.permissions.includes('queue.reprioritize') ?? false;

  const branchId = user?.branchId ?? null;
  const date = visitDate;

  const laneQueries = useQueries({
    queries: LANE_STATUSES.map((status) => ({
      queryKey: ['queue-tickets', 'lane', status, branchId, date, doctorFilterId, roomFilterId],
      queryFn: () =>
        queueApi.listQueueTickets({
          branchId: branchId ?? undefined,
          doctorId: doctorFilterId || undefined,
          roomId: roomFilterId || undefined,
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
    queryKey: ['queue-tickets', 'count', 'COMPLETED', branchId, date, doctorFilterId, roomFilterId],
    queryFn: () =>
      queueApi.listQueueTickets({
        branchId: branchId ?? undefined,
        doctorId: doctorFilterId || undefined,
        roomId: roomFilterId || undefined,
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

  const doctors = useMemo(() => doctorsQuery.data?.items ?? [], [doctorsQuery.data]);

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

  // Ba cột theo trạng thái server trả về; giữ nguyên thứ tự đó, không sắp xếp lại.
  const lanes = useMemo(
    () => ({
      waiting: mergedWaiting,
      called: calledQuery?.data?.items ?? [],
      inProgress: inProgressQuery?.data?.items ?? [],
    }),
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

  const boardTickets = [...lanes.waiting, ...lanes.called, ...lanes.inProgress];

  const selectedTicket = selectedTicketId
    ? boardTickets.find((ticket) => ticket.queueTicketId === selectedTicketId) ?? null
    : null;

  const priorityTicket = priorityTicketId
    ? boardTickets.find((ticket) => ticket.queueTicketId === priorityTicketId) ?? null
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

  const boardItems = boardTickets;

  const doctorOptions = doctors.map((doctor) => ({
    value: doctor.id,
    label: doctor.fullName,
  }));

  const roomOptions = (roomsQuery.data?.items ?? []).map((room) => ({
    value: room.roomId,
    label: `${room.roomCode} • ${room.roomName}`,
  }));

  const transferDoctorOptions = doctors
    .filter((doctor) => doctor.id !== selectedTicket?.doctorId)
    .map((doctor) => ({
      value: doctor.id,
      label: doctor.fullName,
    }));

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

  const closeModal = () => {
    setSelectedTicketId(null);
    setActionMode('detail');
    setFormError(null);
    setFieldErrors({});
    setReason('');
  };

  const openAction = (ticket: QueueTicket, mode: ActionMode) => {
    setSelectedTicketId(ticket.queueTicketId);
    setActionMode(mode);
    setFormError(null);
    setFieldErrors({});
    setTargetDoctorId(ticket.doctorId ?? '');
    setTargetRoomId(ticket.roomId ?? '');
    setReason('');
    setPriorityScore(String(ticket.priorityScore ?? 300));
  };

  const closePriorityPopup = () => {
    setPriorityTicketId(null);
    setPriorityError(null);
    setPriorityFieldErrors({});
    setReason('');
  };

  const openPriority = (ticket: QueueTicket) => {
    // Đóng modal chi tiết (nếu đang mở) để chỉ một popup hiển thị tại một thời điểm.
    setSelectedTicketId(null);
    setActionMode('detail');
    setFormError(null);
    setFieldErrors({});
    setPriorityTicketId(ticket.queueTicketId);
    setPriorityError(null);
    setPriorityFieldErrors({});
    setReason('');
    setPriorityScore(String(ticket.priorityScore ?? 300));
  };

  const invalidateBoard = () => {
    void queryClient.invalidateQueries({ queryKey: ['queue-tickets'] });
  };

  const handleMutationError = (error: unknown) => {
    setFieldErrors({});
    if (!(error instanceof ApiError)) {
      setFormError('Không thể kết nối tới máy chủ. Vui lòng thử lại.');
      return;
    }
    if (error.code === 'QUEUE_ORDER_CONFLICT' || error.code === 'INVALID_STATE_TRANSITION') {
      setFormError(error.message || 'Hàng đợi vừa thay đổi. Vui lòng kiểm tra lại.');
      invalidateBoard();
      return;
    }
    if (error.status === 403) {
      setFormError('Bạn không có quyền thao tác với cơ sở này.');
      invalidateBoard();
      return;
    }
    if (error.code === 'VALIDATION_ERROR' && error.fieldErrors?.length) {
      setFieldErrors(
        Object.fromEntries(error.fieldErrors.map((field) => [field.field, field.message])),
      );
    }
    setFormError(error.message || 'Không thực hiện được thao tác.');
  };

  // Lỗi của popup Ưu tiên hiện trong chính ConfirmModal; popup chỉ đóng khi thành công.
  const handlePriorityError = (error: unknown) => {
    setPriorityFieldErrors({});
    if (!(error instanceof ApiError)) {
      setPriorityError('Không thể kết nối tới máy chủ. Vui lòng thử lại.');
      return;
    }
    if (error.code === 'QUEUE_ORDER_CONFLICT' || error.code === 'INVALID_STATE_TRANSITION') {
      setPriorityError(error.message || 'Hàng đợi vừa thay đổi. Vui lòng kiểm tra lại.');
      invalidateBoard();
      return;
    }
    if (error.status === 403) {
      setPriorityError('Bạn không có quyền thao tác với cơ sở này.');
      invalidateBoard();
      return;
    }
    if (error.code === 'VALIDATION_ERROR' && error.fieldErrors?.length) {
      setPriorityFieldErrors(
        Object.fromEntries(error.fieldErrors.map((field) => [field.field, field.message])),
      );
    }
    setPriorityError(error.message || 'Không thực hiện được thao tác.');
  };

  const dispatchMutation = useMutation({
    mutationFn: (vars: { id: string; doctorId: string; roomId?: string }) =>
      queueApi.dispatchQueueTicket(vars.id, {
        doctorId: vars.doctorId,
        roomId: vars.roomId,
      }),
    onSuccess: () => {
      closeModal();
      invalidateBoard();
    },
    onError: handleMutationError,
  });

  const transferMutation = useMutation({
    mutationFn: (vars: {
      id: string;
      toDoctorId: string;
      toRoomId?: string;
      reason: string;
    }) =>
      queueApi.transferQueueTicket(vars.id, {
        toDoctorId: vars.toDoctorId,
        toRoomId: vars.toRoomId,
        reason: vars.reason,
      }),
    onSuccess: () => {
      closeModal();
      invalidateBoard();
    },
    onError: handleMutationError,
  });

  const reprioritizeMutation = useMutation({
    mutationFn: (vars: { id: string; priorityScore: number; reason: string }) =>
      queueApi.reprioritizeQueueTicket(vars.id, {
        priorityScore: vars.priorityScore,
        reason: vars.reason,
      }),
    onSuccess: () => {
      closePriorityPopup();
      invalidateBoard();
    },
    onError: handlePriorityError,
  });

  const submitDispatch = () => {
    if (!selectedTicket) return;
    setFormError(null);
    const errors: Record<string, string> = {};
    if (!targetDoctorId) errors.doctorId = 'Vui lòng chọn bác sĩ.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    dispatchMutation.mutate({
      id: selectedTicket.queueTicketId,
      doctorId: targetDoctorId,
      roomId: targetRoomId || undefined,
    });
  };

  const submitTransfer = () => {
    if (!selectedTicket) return;
    setFormError(null);
    const errors: Record<string, string> = {};
    if (!targetDoctorId || targetDoctorId === selectedTicket.doctorId) {
      errors.toDoctorId = 'Vui lòng chọn bác sĩ đích khác bác sĩ hiện tại.';
    }
    if (!reason.trim()) errors.reason = 'Vui lòng nhập lý do chuyển.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    transferMutation.mutate({
      id: selectedTicket.queueTicketId,
      toDoctorId: targetDoctorId,
      toRoomId: targetRoomId || undefined,
      reason: reason.trim(),
    });
  };

  const submitReprioritize = () => {
    if (!priorityTicket) return;
    setPriorityError(null);
    const score = Number(priorityScore);
    const errors: Record<string, string> = {};
    if (!Number.isInteger(score) || score < 0 || score > 1000) {
      errors.priorityScore = 'Điểm ưu tiên phải là số nguyên từ 0 đến 1000.';
    }
    setPriorityFieldErrors(errors);
    if (!reason.trim()) {
      setPriorityError('Vui lòng nhập lý do đổi ưu tiên.');
      return;
    }
    if (Object.keys(errors).length > 0) return;
    reprioritizeMutation.mutate({
      id: priorityTicket.queueTicketId,
      priorityScore: score,
      reason: reason.trim(),
    });
  };

  const renderTicketCard = (ticket: QueueTicket, laneKey: LaneConfig['key']) => {
    const isWaiting = laneKey === 'waiting';
    const showDispatch = isWaiting && canDispatch && !ticket.roomId;
    const showTransfer = isWaiting && canTransfer && Boolean(ticket.doctorId);
    const showPriority = isWaiting && canReprioritize;
    const hasActions = showDispatch || showTransfer || showPriority;

    return (
      <article
        key={ticket.queueTicketId}
        className="queue-board__ticket"
        data-testid="queue-board-ticket-code"
      >
        <button
          type="button"
          className="queue-board__ticket-main"
          onClick={() => openAction(ticket, 'detail')}
          aria-label={`Xem chi tiết lượt ${ticket.ticketCode} của ${patientName(ticket.patientId)}`}
        >
          <QueueTicketCard
            ticketNumber={ticket.ticketCode}
            statusLabel={QUEUE_STATUS_LABEL[ticket.status] ?? ticket.status}
            statusTone={QUEUE_STATUS_TONE[ticket.status] ?? 'neutral'}
            position={ticket.position ?? null}
            estimatedWaitMinutes={ticket.estimatedWaitMinutes ?? null}
            roomName={roomLabel(ticket.roomId) ?? undefined}
            doctorName={ticket.doctorId ? doctorLabel(ticket.doctorId) : undefined}
            priorityLabel={priorityLabel(ticket.priorityScore ?? 0, ticket.source)}
            patientName={patientName(ticket.patientId)}
            patientCode={patientsById.get(ticket.patientId)?.patientCode}
            checkedInAtLabel={formatCheckInTime(ticket.checkedInAt)}
          />
        </button>
        {hasActions && (
          <div className="queue-board__card-actions">
            {showDispatch && (
              <button
                type="button"
                className="queue-board__action"
                aria-label={`Điều phối lượt ${ticket.ticketCode}`}
                onClick={() => openAction(ticket, 'dispatch')}
              >
                Điều phối
              </button>
            )}
            {showTransfer && (
              <button
                type="button"
                className="queue-board__action"
                aria-label={`Chuyển BS lượt ${ticket.ticketCode}`}
                onClick={() => openAction(ticket, 'transfer')}
              >
                Chuyển BS
              </button>
            )}
            {showPriority && (
              <button
                type="button"
                className="queue-board__action"
                aria-label={`Ưu tiên lượt ${ticket.ticketCode}`}
                onClick={() => openPriority(ticket)}
              >
                Ưu tiên
              </button>
            )}
          </div>
        )}
      </article>
    );
  };

  const renderLane = (
    lane: LaneConfig,
    items: QueueTicket[],
    loading: boolean,
    error: boolean,
    onRetry: () => void,
  ) => {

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
              onRetry={onRetry}
            />
          )}
          {!loading && !error && items.length === 0 && <EmptyState title={lane.emptyTitle} />}
          {!loading && !error && items.length > 0 && (
            <div className="queue-board__cards">
              {items.map((ticket) => renderTicketCard(ticket, lane.key))}
            </div>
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
          <section className="queue-board__filters" aria-label="Bộ lọc hàng đợi">
            <FormField id="queue-filter-date" label="Ngày khám">
              <DatePicker
                id="queue-filter-date"
                value={visitDate}
                max={todayYmd()}
                onChange={(event) => setVisitDate(event.target.value || todayYmd())}
              />
            </FormField>
            <FormField id="queue-filter-doctor" label="Bác sĩ">
              <Select
                id="queue-filter-doctor"
                placeholder="Tất cả bác sĩ"
                value={doctorFilterId}
                options={doctorOptions}
                disabled={doctorsQuery.isLoading}
                onChange={(event) => setDoctorFilterId(event.target.value)}
              />
            </FormField>
            <FormField id="queue-filter-room" label="Phòng khám">
              <Select
                id="queue-filter-room"
                placeholder="Tất cả phòng khám"
                value={roomFilterId}
                options={roomOptions}
                disabled={roomsQuery.isLoading}
                onChange={(event) => setRoomFilterId(event.target.value)}
              />
            </FormField>
          </section>

          <section className="queue-board__doctors queue-board__doctors--chips" aria-label="Trạng thái bác sĩ">
            <header className="queue-board__doctors-head">
              <h2>Trạng thái bác sĩ</h2>
              <span>
                Trong ca hiện tại • chỉ đọc •{' '}
                <span data-testid="metric-doctors-ready">
                  {metricValue(
                    doctorsQuery.isLoading ||
                      doctorStatusQueries.some((query) => query.isLoading),
                    doctorsQuery.isError,
                    doctorsReady,
                  )}
                </span>{' '}
                bác sĩ sẵn sàng
              </span>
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

          <section className="queue-board__metrics" aria-label="Số liệu hàng đợi">
            <StatCard
              label="Đang chờ"
              value={metricValue(
                isBoardLoading,
                Boolean(boardErrorQuery),
                totalByStatus.WAITING + totalByStatus.LATE,
              )}
              detail="WAITING + đến trễ"
              testId="metric-waiting"
            />
            <StatCard
              label="Đã gọi"
              value={metricValue(
                isBoardLoading,
                Boolean(boardErrorQuery),
                totalByStatus.CALLED,
              )}
              detail="Đã phân công"
              testId="metric-called"
            />
            <StatCard
              label="Đang khám"
              value={metricValue(
                isBoardLoading,
                Boolean(boardErrorQuery),
                totalByStatus.IN_PROGRESS,
              )}
              detail="Trong phòng khám"
              testId="metric-in-progress"
            />
            <StatCard
              label="Đã hoàn tất"
              value={metricValue(
                completedQuery.isLoading,
                completedQuery.isError,
                completedQuery.data?.total ?? 0,
              )}
              detail="Trong ngày đã chọn"
              testId="metric-completed"
            />
          </section>

          <div className="queue-board__banner">
            <Alert tone="info" title="Thứ tự hàng đợi do Queue Service quyết định">
              Giao diện hiển thị đúng thứ tự từ Queue Service và không tự sắp xếp lại lượt khám.
              Phạm vi dữ liệu: BRANCH — cơ sở của tài khoản hiện tại.
            </Alert>
          </div>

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
              {renderLane(
                LANES[0]!,
                lanes.waiting,
                Boolean(waitingQuery?.isLoading || lateQuery?.isLoading),
                Boolean(waitingQuery?.isError || lateQuery?.isError),
                () => {
                  void waitingQuery?.refetch();
                  void lateQuery?.refetch();
                },
              )}
              {renderLane(
                LANES[1]!,
                lanes.called,
                Boolean(calledQuery?.isLoading),
                Boolean(calledQuery?.isError),
                () => void calledQuery?.refetch(),
              )}
              {renderLane(
                LANES[2]!,
                lanes.inProgress,
                Boolean(inProgressQuery?.isLoading),
                Boolean(inProgressQuery?.isError),
                () => void inProgressQuery?.refetch(),
              )}
            </section>
          )}

          {LANE_STATUSES.some(
            (_status, index) =>
              (laneQueries[index]?.data?.total ?? 0) >
              (laneQueries[index]?.data?.items.length ?? 0),
          ) && (
            <p className="queue-board__truncated">
              Một số lane đang hiển thị tối đa {PAGE_SIZE} phiếu/trạng thái. Dùng bộ lọc
              ngày/bác sĩ/phòng khám để thu hẹp danh sách.
            </p>
          )}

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
            title={
              selectedTicket
                ? `${ACTION_TITLE[actionMode]} • ${selectedTicket.ticketCode}`
                : ACTION_TITLE[actionMode]
            }
            onClose={closeModal}
            footer={
              actionMode === 'detail' ? (
                <div className="queue-board__modal-footer">
                  <Button variant="ghost" onClick={closeModal}>
                    Đóng
                  </Button>
                  {selectedTicket && isWaitingStatus(selectedTicket) && canReprioritize && (
                    <Button variant="outline" onClick={() => openPriority(selectedTicket)}>
                      Ưu tiên
                    </Button>
                  )}
                  {selectedTicket &&
                    isWaitingStatus(selectedTicket) &&
                    canDispatch &&
                    !selectedTicket.roomId && (
                      <Button onClick={() => openAction(selectedTicket, 'dispatch')}>
                        Điều phối
                      </Button>
                    )}
                  {selectedTicket &&
                    isWaitingStatus(selectedTicket) &&
                    canTransfer &&
                    selectedTicket.doctorId && (
                      <Button onClick={() => openAction(selectedTicket, 'transfer')}>
                        Chuyển BS
                      </Button>
                    )}
                </div>
              ) : (
                <div className="queue-board__modal-footer">
                  <Button
                    variant="ghost"
                    onClick={() => setActionMode('detail')}
                    disabled={
                      dispatchMutation.isPending ||
                      transferMutation.isPending ||
                      reprioritizeMutation.isPending
                    }
                  >
                    Quay lại
                  </Button>
                  {actionMode === 'dispatch' && (
                    <Button onClick={submitDispatch} loading={dispatchMutation.isPending}>
                      Xác nhận điều phối
                    </Button>
                  )}
                  {actionMode === 'transfer' && (
                    <Button onClick={submitTransfer} loading={transferMutation.isPending}>
                      Xác nhận chuyển
                    </Button>
                  )}
                </div>
              )
            }
          >
            {selectedTicket && (
              <div className="queue-board__form">
                {formError && (
                  <Alert tone="danger" title="Không thực hiện được thao tác">
                    {formError}
                  </Alert>
                )}

                {actionMode === 'detail' && (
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

                {actionMode === 'dispatch' && (
                  <>
                    <FormField
                      id="dispatch-doctor"
                      label="Bác sĩ phụ trách"
                      required
                      error={fieldErrors.doctorId}
                    >
                      <Select
                        id="dispatch-doctor"
                        placeholder="Chọn bác sĩ"
                        value={targetDoctorId}
                        options={doctorOptions}
                        hasError={Boolean(fieldErrors.doctorId)}
                        onChange={(event) => setTargetDoctorId(event.target.value)}
                      />
                    </FormField>
                    <FormField id="dispatch-room" label="Phòng khám" hint="Có thể phân phòng sau.">
                      <Select
                        id="dispatch-room"
                        placeholder="Chưa phân phòng"
                        value={targetRoomId}
                        options={roomOptions}
                        onChange={(event) => setTargetRoomId(event.target.value)}
                      />
                    </FormField>
                  </>
                )}

                {actionMode === 'transfer' && (
                  <>
                    <FormField
                      id="transfer-doctor"
                      label="Bác sĩ đích"
                      required
                      error={fieldErrors.toDoctorId}
                    >
                      <Select
                        id="transfer-doctor"
                        placeholder="Chọn bác sĩ đích"
                        value={targetDoctorId}
                        options={transferDoctorOptions}
                        hasError={Boolean(fieldErrors.toDoctorId)}
                        onChange={(event) => setTargetDoctorId(event.target.value)}
                      />
                    </FormField>
                    <FormField id="transfer-room" label="Phòng khám mới">
                      <Select
                        id="transfer-room"
                        placeholder="Giữ nguyên phòng hiện tại"
                        value={targetRoomId}
                        options={roomOptions}
                        onChange={(event) => setTargetRoomId(event.target.value)}
                      />
                    </FormField>
                    <AuditReasonField
                      id="transfer-reason"
                      label="Lý do chuyển"
                      value={reason}
                      onChange={setReason}
                      error={fieldErrors.reason}
                      placeholder="Ví dụ: bác sĩ phụ trách hết ca"
                    />
                  </>
                )}

              </div>
            )}
          </Modal>

          <ConfirmModal
            open={Boolean(priorityTicket)}
            title={priorityTicket ? `Đổi ưu tiên • ${priorityTicket.ticketCode}` : 'Đổi ưu tiên'}
            confirmLabel="Lưu ưu tiên"
            confirmLoading={reprioritizeMutation.isPending}
            onConfirm={submitReprioritize}
            onClose={closePriorityPopup}
            error={priorityError}
            reasonLabel="Lý do đổi ưu tiên"
            reasonId="priority-reason"
            reasonValue={reason}
            onReasonChange={setReason}
            reasonPlaceholder="Ví dụ: bệnh nhân có chỉ định ưu tiên"
          >
            {priorityTicket && (
              <>
                <p className="queue-board__priority-note">
                  Đặt lại điểm ưu tiên cho lượt {priorityTicket.ticketCode} của{' '}
                  {patientName(priorityTicket.patientId)}. Hiện tại:{' '}
                  {priorityLabel(priorityTicket.priorityScore ?? 0, priorityTicket.source)}.
                </p>
                <FormField
                  id="reprioritize-score"
                  label="Điểm ưu tiên"
                  required
                  hint="Số nguyên 0–1000. Policy mặc định: 300 đúng giờ, 200 đến trễ, 100 walk-in."
                  error={priorityFieldErrors.priorityScore}
                >
                  <Input
                    id="reprioritize-score"
                    type="number"
                    min={0}
                    max={1000}
                    step={1}
                    value={priorityScore}
                    hasError={Boolean(priorityFieldErrors.priorityScore)}
                    onChange={(event) => setPriorityScore(event.target.value)}
                  />
                </FormField>
              </>
            )}
          </ConfirmModal>
        </>
      )}
    </StaffShell>
  );
}
