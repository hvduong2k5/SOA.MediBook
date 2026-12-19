import { useTicketLocation } from '@/lib/useTicketLocation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import { patientsApi } from '@/api/endpoints/patients';
import { queueApi } from '@/api/endpoints/queue';
import type { Appointment, AppointmentStatus, CheckIn, QueueTicket } from '@/api/types';
import {
  Alert,
  Button,
  ConfirmModal,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  PublishChecklist,
  type PublishChecklistItem,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
  type BadgeTone,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { ictDayRange } from '@/lib/booking';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';
import './ReceptionCheckInPage.css';

const GRACE_MINUTES = 15;

function minutesSinceStart(appointment: Appointment): number {
  const start = new Date(`${appointment.scheduledDate}T${appointment.startTime}:00`);
  if (Number.isNaN(start.getTime())) return 0;
  return Math.floor((Date.now() - start.getTime()) / 60_000);
}

const STATUS_META: Record<AppointmentStatus, { label: string; tone: BadgeTone }> = {  PENDING: { label: 'Chờ xác nhận', tone: 'warning' },
  CONFIRMED: { label: 'Đã xác nhận', tone: 'info' },
  CHECKED_IN: { label: 'Đã check-in', tone: 'success' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'info' },
  COMPLETED: { label: 'Đã hoàn tất', tone: 'success' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
  NO_SHOW: { label: 'Không đến', tone: 'danger' },
  EXPIRED: { label: 'Quá hạn', tone: 'danger' },
};

function todayLocalIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}

function formatDateVi(ymd: string): string {
  const date = new Date(`${ymd}T00:00:00`);
  if (Number.isNaN(date.getTime())) return ymd;
  return date.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function matchesSearch(appointment: Appointment, query: string): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  return [appointment.id, appointment.appointmentCode, appointment.patientName, appointment.patientId]
    .filter((value): value is string => Boolean(value))
    .some((value) => value.toLowerCase().includes(needle));
}

export function ReceptionCheckInPage() {
  usePageMeta(
    'Check-in bệnh nhân có lịch',
    'Nhân viên tiếp đón tra cứu lịch hẹn trong ngày, xác minh bệnh nhân và check-in để phát hành số thứ tự.',
  );

  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [date, setDate] = useState(todayLocalIso);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkInResult, setCheckInResult] = useState<CheckIn | null>(null);
  const [existingTicket, setExistingTicket] = useState<QueueTicket | null>(null);
  const [alreadyCheckedIn, setAlreadyCheckedIn] = useState(false);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [walkInSuggested, setWalkInSuggested] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateUuid());
  const [reasonAction, setReasonAction] = useState<'late' | 'no-show' | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [identityVerified, setIdentityVerified] = useState(false);
  const [scheduleVerified, setScheduleVerified] = useState(false);
  const [branchFilter, setBranchFilter] = useState('all');
  const [doctorFilter, setDoctorFilter] = useState('all');
  const [roomFilter, setRoomFilter] = useState('all');
  const inFlightRef = useRef(false);

  const appointmentsQuery = useQuery({
    queryKey: ['reception', 'checkin', 'appointments', user?.branchId, date],
    queryFn: async () => {
      const range = ictDayRange(date);
      const params = { branchId: user?.branchId ?? undefined, ...range, pageSize: 50 };
      const first = await appointmentsApi.listAppointments({ ...params, page: 1 });
      const items = [...first.items];
      for (let page = 2; page <= Math.ceil(first.total / (first.pageSize || 50)); page++) {
        const next = await appointmentsApi.listAppointments({ ...params, page });
        items.push(...next.items);
        if (!next.items.length) break;
      }
      return { ...first, items };
    },
    enabled: Boolean(user?.branchId && date),
  });

  const appointments = useMemo(
    () => appointmentsQuery.data?.items ?? [],
    [appointmentsQuery.data?.items],
  );

  // Scheduling appointment DTOs carry doctorId only; resolve names from catalog.
  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', 'reception-checkin'],
    queryFn: () => catalogApi.listDoctors({ page: 1, pageSize: 100 }),
    enabled: Boolean(user?.branchId),
  });
  const doctorNameById = useMemo(
    () => new Map((doctorsQuery.data?.items ?? []).map((d) => [d.id, d.fullName])),
    [doctorsQuery.data?.items],
  );

  const branchOptions = useMemo(() => {
    const byId = new Map<string, string>();
    appointments.forEach((appointment) => {
      if (!byId.has(appointment.branchId)) {
        byId.set(appointment.branchId, appointment.branchName ?? appointment.branchId);
      }
    });
    return [
      { value: 'all', label: 'Tất cả cơ sở' },
      ...[...byId.entries()].map(([value, label]) => ({ value, label })),
    ];
  }, [appointments]);

  const doctorOptions = useMemo(() => {
    const byId = new Map<string, string>();
    appointments.forEach((appointment) => {
      if (!byId.has(appointment.doctorId)) {
        byId.set(
          appointment.doctorId,
          appointment.doctorName ?? doctorNameById.get(appointment.doctorId) ?? 'Bác sĩ',
        );
      }
    });
    return [
      { value: 'all', label: 'Tất cả bác sĩ' },
      ...[...byId.entries()].map(([value, label]) => ({ value, label })),
    ];
  }, [appointments, doctorNameById]);

  const roomOptions = useMemo(() => {
    const names = new Set(
      appointments.map((appointment) => appointment.roomName ?? 'Chưa xếp phòng'),
    );
    return [
      { value: 'all', label: 'Tất cả phòng' },
      ...[...names].map((name) => ({ value: name, label: name })),
    ];
  }, [appointments]);

  const filteredAppointments = useMemo(
    () =>
      appointments.filter((appointment) => {
        if (branchFilter !== 'all' && appointment.branchId !== branchFilter) return false;
        if (doctorFilter !== 'all' && appointment.doctorId !== doctorFilter) return false;
        if (
          roomFilter !== 'all' &&
          (appointment.roomName ?? 'Chưa xếp phòng') !== roomFilter
        )
          return false;
        return true;
      }),
    [appointments, branchFilter, doctorFilter, roomFilter],
  );

  const directMatches = useMemo(
    () => filteredAppointments.filter((appointment) => matchesSearch(appointment, search)),
    [filteredAppointments, search],
  );

  const needsPatientLookup = Boolean(search) && directMatches.length === 0;

  const patientLookupQuery = useQuery({
    queryKey: ['reception', 'checkin', 'patients', user?.branchId, search],
    queryFn: () =>
      patientsApi.listPatients({
        q: search,
        branchId: user?.branchId ?? undefined,
        page: 1,
        pageSize: 20,
      }),
    enabled: Boolean(user?.branchId) && needsPatientLookup,
  });

  const matchedPatientIds = useMemo(
    () => new Set((patientLookupQuery.data?.items ?? []).map((patient) => patient.id)),
    [patientLookupQuery.data?.items],
  );

  const results = useMemo(() => {
    if (!search) return filteredAppointments;
    if (directMatches.length > 0) return directMatches;
    return filteredAppointments.filter((appointment) =>
      matchedPatientIds.has(appointment.patientId),
    );
  }, [directMatches, filteredAppointments, matchedPatientIds, search]);

  const isSearchPending =
    needsPatientLookup &&
    (patientLookupQuery.isLoading || patientLookupQuery.isFetching);

  useEffect(() => {
    if (selectedId && !results.some((appointment) => appointment.id === selectedId)) {
      setSelectedId(null);
    }
  }, [results, selectedId]);

  const selectedAppointment = useMemo(
    () => results.find((appointment) => appointment.id === selectedId) ?? null,
    [results, selectedId],
  );

  useEffect(() => {
    setCheckInResult(null);
    setExistingTicket(null);
    setAlreadyCheckedIn(false);
    setCheckInError(null);
    setWalkInSuggested(false);
    setTicketError(null);
    setReasonAction(null);
    setReason('');
    setReasonError(null);
    setConfirmOpen(false);
    setIdentityVerified(false);
    setScheduleVerified(false);
    setIdempotencyKey(generateUuid());
  }, [selectedId, selectedAppointment?.scheduledAt, selectedAppointment?.doctorId]);

  useEffect(() => {
    const ticketId = selectedAppointment?.queueTicketId;
    if (!ticketId) {
      setExistingTicket(null);
      return;
    }
    let cancelled = false;
    queueApi
      .getQueueTicket(ticketId)
      .then((response) => {
        if (!cancelled) setExistingTicket(response.data);
      })
      .catch(() => {
        if (!cancelled) setExistingTicket(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedAppointment?.queueTicketId]);

  const activeTicket = checkInResult?.queueTicket ?? existingTicket;
  const { roomName: ticketRoomName } = useTicketLocation(activeTicket);
  const selectedPatientId = selectedAppointment?.patientId;
  const selectedPatient = useQuery({
    queryKey: ['patients', 'detail', selectedPatientId],
    queryFn: () => patientsApi.getPatient(selectedPatientId!),
    enabled: Boolean(selectedPatientId && !selectedAppointment?.patientName),
  });
  const patientLabel = selectedAppointment?.patientName ?? selectedPatient.data?.data.fullName ?? 'Bệnh nhân';
  const minutesLate =
    selectedAppointment !== null ? minutesSinceStart(selectedAppointment) : 0;
  const graceExceeded = minutesLate > GRACE_MINUTES;
  const isLateWithinGrace = minutesLate > 0 && !graceExceeded;

  const checkInMutation = useMutation({
    mutationFn: (appointmentId: string) =>
      queueApi.checkInPatient(
        { appointmentId, checkInMethod: 'RECEPTION' },
        idempotencyKey,
      ),
    onSuccess: (response) => {
      setCheckInResult(response.data);
      setAlreadyCheckedIn(false);
      setCheckInError(null);
      setWalkInSuggested(false);
      setConfirmOpen(false);
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'checkin', 'appointments'],
      });
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'INVALID_STATE_TRANSITION') {
        try {
          const existing = await queueApi.listCheckIns({
            branchId: user?.branchId ?? undefined,
            date,
            pageSize: 50,
          });
          const previous = existing.items.find(
            (item) => item.appointmentId === selectedAppointment?.id,
          );
          if (previous) {
            setCheckInResult(previous);
            setAlreadyCheckedIn(true);
            setCheckInError(null);
            setConfirmOpen(false);
            return;
          }
        } catch {
          // Không tải được check-in cũ: rơi xuống thông báo chung.
        }
        void appointmentsQuery.refetch();
        setCheckInError(
          'Trạng thái lịch đã thay đổi. Vui lòng kiểm tra lại lịch trước khi tiếp nhận.',
        );
        return;
      }
      if (error instanceof ApiError && error.code === 'GRACE_PERIOD_EXCEEDED') {
        setWalkInSuggested(true);
        setCheckInError(
          'Bệnh nhân đã quá 15 phút grace period kể từ giờ hẹn nên không thể check-in theo lịch. Vui lòng tiếp nhận theo hình thức walk-in.',
        );
        return;
      }
      setCheckInError(
        error instanceof ApiError
          ? error.message
          : 'Không thể check-in. Vui lòng thử lại.',
      );
    },
  });

  const handleCheckIn = () => {
    if (!selectedAppointment || inFlightRef.current) return;
    inFlightRef.current = true;
    setCheckInError(null);
    checkInMutation.mutate(selectedAppointment.id, {
      onSettled: () => {
        inFlightRef.current = false;
      },
    });
  };

  const applyTicketUpdate = (ticket: QueueTicket) => {
    setExistingTicket(ticket);
    setCheckInResult((previous) =>
      previous ? { ...previous, queueTicket: ticket } : previous,
    );
  };

  const closeReasonModal = () => {
    setReasonAction(null);
    setReason('');
    setReasonError(null);
  };

  const lateMutation = useMutation({
    mutationFn: (payload: { ticketId: string; reason: string }) =>
      queueApi.markQueueTicketLate(payload.ticketId, { reason: payload.reason }),
    onSuccess: (response) => {
      applyTicketUpdate(response.data);
      setTicketError(null);
      closeReasonModal();
    },
    onError: (error) => {
      setTicketError(
        error instanceof ApiError
          ? error.message
          : 'Không thể đánh dấu bệnh nhân đến trễ.',
      );
    },
  });

  const noShowMutation = useMutation({
    mutationFn: (payload: { ticketId: string; reason: string }) =>
      queueApi.markQueueTicketNoShow(payload.ticketId, { reason: payload.reason }),
    onSuccess: (response) => {
      applyTicketUpdate(response.data);
      setTicketError(null);
      closeReasonModal();
    },
    onError: (error) => {
      setTicketError(
        error instanceof ApiError
          ? error.message
          : 'Không thể đánh dấu bệnh nhân không đến.',
      );
    },
  });

  const handleReasonSubmit = () => {
    if (!activeTicket || !reasonAction) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      setReasonError('Vui lòng nhập lý do.');
      return;
    }
    setReasonError(null);
    setTicketError(null);
    if (reasonAction === 'late') {
      lateMutation.mutate({ ticketId: activeTicket.queueTicketId, reason: trimmed });
    } else {
      noShowMutation.mutate({ ticketId: activeTicket.queueTicketId, reason: trimmed });
    }
  };

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const topbarRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
    </div>
  );

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSearch(searchInput.trim());
    void appointmentsQuery.refetch();
  };

  const handleResetSearch = () => {
    setSearchInput('');
    setSearch('');
    setBranchFilter('all');
    setDoctorFilter('all');
    setRoomFilter('all');
  };

  const eligible = selectedAppointment && !selectedAppointment.queueTicketId &&
    (selectedAppointment.status === 'PENDING' || selectedAppointment.status === 'CONFIRMED');

  const criteria = selectedAppointment
    ? [
        {
          key: 'patient',
          label: 'Đúng bệnh nhân',
          detail: identityVerified ? 'Đã đối chiếu giấy tờ' : 'Cần đối chiếu giấy tờ',
          ok: Boolean(selectedAppointment.patientId) && identityVerified,
        },
        {
          key: 'schedule',
          label: 'Đúng lịch hẹn',
          detail: `${selectedAppointment.appointmentCode ?? selectedAppointment.id} · ${selectedAppointment.startTime}${selectedAppointment.endTime ? `–${selectedAppointment.endTime}` : ''}`,
          ok: Boolean(eligible) && selectedAppointment.scheduledDate === date && scheduleVerified,
        },
        {
          key: 'branch',
          label: 'Đúng cơ sở',
          detail: selectedAppointment.branchName ?? 'Cơ sở được phân công',
          ok: Boolean(user?.branchId) && selectedAppointment.branchId === user?.branchId,
        },
      ]
    : [];

  const isVerified = criteria.length > 0 && criteria.every((item) => item.ok);

  const checklistItems: PublishChecklistItem[] = selectedAppointment
    ? criteria.map((item) => ({
        key: item.key,
        label: item.label,
        description: item.detail,
        passed: item.ok,
      }))
    : [
        {
          key: 'patient',
          label: 'Đúng bệnh nhân',
          description: 'Chưa chọn lịch hẹn',
          passed: false,
        },
        {
          key: 'schedule',
          label: 'Đúng lịch hẹn',
          description: 'Chưa chọn lịch hẹn',
          passed: false,
        },
        {
          key: 'branch',
          label: 'Đúng cơ sở',
          description: 'Chưa chọn lịch hẹn',
          passed: false,
        },
      ];

  const isManualVerified = identityVerified && scheduleVerified;

  const canConfirmCheckIn =
    Boolean(selectedAppointment) &&
    isVerified &&
    isManualVerified &&
    !graceExceeded &&
    !appointmentsQuery.isError &&
    !checkInMutation.isPending &&
    !activeTicket;

  const handleOpenConfirm = async () => {
    if (!canConfirmCheckIn || !selectedAppointment) return;
    setCheckInError(null);
    setTicketError(null);
    const refreshed = await appointmentsQuery.refetch();
    const latest = refreshed.data?.items.find((item) => item.id === selectedAppointment.id);
    if (refreshed.isError || !latest || latest.queueTicketId ||
        latest.status !== selectedAppointment.status ||
        latest.scheduledAt !== selectedAppointment.scheduledAt ||
        latest.doctorId !== selectedAppointment.doctorId) {
      setTicketError('Không thể xác nhận lịch hiện tại. Hãy kiểm tra lại thông tin tiếp nhận.');
      setIdentityVerified(false);
      setScheduleVerified(false);
      return;
    }
    setConfirmOpen(true);
  };

  const openReasonModal = (action: 'late' | 'no-show') => {
    setReason('');
    setReasonError(null);
    setTicketError(null);
    setReasonAction(action);
  };

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Quầy tiếp đón'}
      pageTitle="Tiếp nhận & check-in"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={topbarRight}
    >
      <PageHeader
        title="Check-in bệnh nhân có lịch"
        subtitle="Tra cứu lịch hẹn trong ngày, xác minh đúng bệnh nhân và phát hành số thứ tự"
        breadcrumbs={[
          { label: 'Tiếp nhận', href: '/reception/queue' },
          { label: 'Check-in bệnh nhân' },
        ]}
      />

      <div className="reception-checkin-split">
        <div className="reception-checkin-left">
          <section className="patient-panel reception-checkin-search" aria-label="Tìm lịch hẹn">
            <form className="reception-checkin-search__form" onSubmit={handleSearchSubmit}>
              <div className="reception-checkin-search__row">
                <FormField id="checkin-search" label="Mã lịch / mã bệnh nhân / số điện thoại">
                  <Input
                    id="checkin-search"
                    aria-label="Mã lịch / mã bệnh nhân / số điện thoại"
                    placeholder="VD: AP-00128, BN-2026-0001, 0901234567"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                  />
                </FormField>
                <FormField id="checkin-date" label="Ngày khám">
                  <Input
                    id="checkin-date"
                    aria-label="Ngày khám"
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value || todayLocalIso())}
                  />
                </FormField>
              </div>
              <div className="reception-checkin-filters">
                <FormField id="checkin-branch" label="Cơ sở">
                  <Select
                    id="checkin-branch"
                    aria-label="Cơ sở"
                    value={branchFilter}
                    options={branchOptions}
                    onChange={(event) => setBranchFilter(event.target.value)}
                  />
                </FormField>
                <FormField id="checkin-doctor" label="Bác sĩ">
                  <Select
                    id="checkin-doctor"
                    aria-label="Bác sĩ"
                    value={doctorFilter}
                    options={doctorOptions}
                    onChange={(event) => setDoctorFilter(event.target.value)}
                  />
                </FormField>
                <FormField id="checkin-room" label="Phòng">
                  <Select
                    id="checkin-room"
                    aria-label="Phòng"
                    value={roomFilter}
                    options={roomOptions}
                    onChange={(event) => setRoomFilter(event.target.value)}
                  />
                </FormField>
              </div>
              <div className="reception-checkin-search__actions">
                <Button type="submit">Tìm lịch</Button>
                {(search ||
                  searchInput ||
                  branchFilter !== 'all' ||
                  doctorFilter !== 'all' ||
                  roomFilter !== 'all') && (
                  <Button type="button" variant="ghost" onClick={handleResetSearch}>
                    Xóa lọc
                  </Button>
                )}
              </div>
            </form>
          </section>

      {appointmentsQuery.isError && (
        <ErrorState
          title="Không thể tải danh sách lịch hẹn"
          description={
            appointmentsQuery.error instanceof Error
              ? appointmentsQuery.error.message
              : undefined
          }
          onRetry={() => void appointmentsQuery.refetch()}
        />
      )}

          <section className="patient-panel" aria-label="Kết quả lịch hẹn">
          <div className="reception-checkin-results__head">
            <h2 className="patient-panel__title">Kết quả lịch hẹn</h2>
            <p className="reception-checkin-results__meta">
              {formatDateVi(date)} · {results.length} lịch hẹn
            </p>
          </div>

          {appointmentsQuery.isLoading && <Skeleton height="220px" />}

          {appointmentsQuery.isSuccess && isSearchPending && <Skeleton height="180px" />}

          {appointmentsQuery.isSuccess && !isSearchPending && results.length === 0 && (
            <EmptyState
              title="Không tìm thấy lịch hẹn phù hợp"
              description="Thử tìm theo mã lịch, mã bệnh nhân hoặc số điện thoại khác, hoặc kiểm tra lại ngày khám."
            />
          )}

          {results.length > 0 && (
            <div className="history-table-wrap">
              <table className="history-table reception-checkin-table">
                <thead>
                  <tr>
                    <th scope="col">Giờ hẹn</th>
                    <th scope="col">Bệnh nhân</th>
                    <th scope="col">Bác sĩ / Phòng</th>
                    <th scope="col">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((appointment) => {
                    const status = STATUS_META[appointment.status];
                    const isSelected = appointment.id === selectedId;
                    return (
                      <tr
                        key={appointment.id}
                        className={isSelected ? 'reception-row--selected' : undefined}
                        aria-selected={isSelected}
                        onClick={() => setSelectedId(appointment.id)}
                      >
                        <td>
                          <strong>
                            {appointment.startTime}
                            {appointment.endTime ? `–${appointment.endTime}` : ''}
                          </strong>
                          <button
                            type="button"
                            className="reception-checkin-link"
                            aria-pressed={isSelected}
                            aria-label={
                              appointment.appointmentCode ?? appointment.id
                            }
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedId(appointment.id);
                            }}
                          >
                            {appointment.appointmentCode ?? appointment.id}
                          </button>
                        </td>
                        <td>
                          <strong>{appointment.patientName ?? 'Bệnh nhân'}</strong>
                          <span className="reception-checkin-table__sub">
                            {appointment.patientId}
                          </span>
                        </td>
                        <td>
                          {appointment.doctorName ?? doctorNameById.get(appointment.doctorId) ?? 'Bác sĩ'}
                          <span className="reception-checkin-table__sub">
                            {appointment.roomName ?? 'Chưa xếp phòng'}
                          </span>
                        </td>
                        <td>
                          <StatusBadge label={status.label} tone={status.tone} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        </div>

        <section
          className="patient-panel reception-checkin-panel"
          aria-label="Xác nhận và kết quả"
        >
          <h2 className="patient-panel__title">Xác nhận và kết quả</h2>

          <ol className="reception-checkin-steps">
            <li className="reception-checkin-step">
              <h3 className="reception-checkin-step__title">1. Tìm lịch</h3>
              {selectedAppointment ? (
                <p className="reception-checkin-step__text">
                  <strong>
                    {selectedAppointment.appointmentCode ?? selectedAppointment.id}
                  </strong>{' '}
                  · {patientLabel} ·{' '}
                  {formatDateVi(selectedAppointment.scheduledDate)}{' '}
                  {selectedAppointment.startTime}
                  {selectedAppointment.endTime ? `–${selectedAppointment.endTime}` : ''}
                </p>
              ) : (
                <p className="reception-checkin-panel__hint">
                  Chọn một lịch hẹn để xác minh và check-in
                </p>
              )}
            </li>

            <li className="reception-checkin-step">
              <h3 className="reception-checkin-step__title">2. Kết quả đã chọn</h3>
              {selectedAppointment ? (
                <div className="reception-checkin-selected-wrap">
                  <table className="reception-checkin-selected-table">
                    <thead>
                      <tr>
                        <th scope="col">Bệnh nhân</th>
                        <th scope="col">Giờ hẹn</th>
                        <th scope="col">Bác sĩ / Phòng</th>
                        <th scope="col">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>{patientLabel}</td>
                        <td>
                          {selectedAppointment.startTime}
                          {selectedAppointment.endTime
                            ? `–${selectedAppointment.endTime}`
                            : ''}
                        </td>
                        <td>
                          {selectedAppointment.doctorName ??
                            doctorNameById.get(selectedAppointment.doctorId) ??
                            'Bác sĩ'}
                          <span className="reception-checkin-table__sub">
                            {selectedAppointment.roomName ?? 'Chưa xếp phòng'}
                          </span>
                        </td>
                        <td>
                          <StatusBadge
                            label={STATUS_META[selectedAppointment.status].label}
                            tone={STATUS_META[selectedAppointment.status].tone}
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="reception-checkin-step__text">
                  Chưa chọn lịch hẹn nào.
                </p>
              )}
            </li>

            <li className="reception-checkin-step">
              <PublishChecklist
                title="3. Xác minh danh tính và giờ hẹn"
                subtitle={
                  selectedAppointment
                    ? `${patientLabel} · ${
                        selectedAppointment.branchName ?? 'Cơ sở được phân công'
                      }`
                    : 'Chọn lịch hẹn để bắt đầu xác minh'
                }
                items={checklistItems}
                className="reception-checkin-checklist-embed"
              />
              {selectedAppointment && (
                <>

              <div className="reception-checkin-panel__status">
                {graceExceeded ? (
                  <StatusBadge label="Quá grace period" tone="danger" />
                ) : isLateWithinGrace ? (
                  <StatusBadge label="Trong grace period" tone="warning" />
                ) : selectedAppointment && !eligible ? (
                  <StatusBadge label={STATUS_META[selectedAppointment.status].label} tone="neutral" />
                ) : isVerified ? (
                  <StatusBadge label="Sẵn sàng check-in" tone="success" />
                ) : (
                  <StatusBadge label="Cần kiểm tra lại" tone="warning" />
                )}
              </div>

              {graceExceeded && (
                <Alert tone="warning" title="Đã quá 15 phút grace period">
                  Bệnh nhân đến sau thời gian grace nên không thể check-in theo lịch.{' '}
                  <Link to="/reception/walk-in">Tiếp nhận walk-in</Link> để giữ chỗ trong hàng đợi.
                </Alert>
              )}

              {isLateWithinGrace && (
                <Alert tone="warning" title="Bệnh nhân đến trễ">
                  Đã qua giờ hẹn nhưng vẫn trong 15 phút grace. Có thể check-in; hệ thống ghi nhận
                  trạng thái LATE_WITHIN_GRACE và ưu tiên sau bệnh nhân đúng giờ.
                </Alert>
              )}

                  <div className="reception-checkin-verify-checks">
                    <label
                      className="reception-checkin-verify-check"
                      htmlFor="checkin-verify-identity"
                    >
                      <input
                        id="checkin-verify-identity"
                        type="checkbox"
                        disabled={!eligible}
                        checked={identityVerified}
                        onChange={(event) => setIdentityVerified(event.target.checked)}
                      />
                      <span>Đã đối chiếu CCCD/BHYT của bệnh nhân</span>
                    </label>
                    <label
                      className="reception-checkin-verify-check"
                      htmlFor="checkin-verify-schedule"
                    >
                      <input
                        id="checkin-verify-schedule"
                        type="checkbox"
                        disabled={!eligible}
                        checked={scheduleVerified}
                        onChange={(event) => setScheduleVerified(event.target.checked)}
                      />
                      <span>Đúng lịch hẹn và cơ sở khám</span>
                    </label>
                  </div>

                  <Alert tone="info" title="Lưu ý trạng thái lịch">
                    Bệnh nhân vào hàng đợi sau khi được cấp số thứ tự.
                  </Alert>
                </>
              )}
            </li>

            <li className="reception-checkin-step">
              <h3 className="reception-checkin-step__title">4. Xử lý đến trễ/No-show</h3>
              <div className="reception-checkin-ticket__queue-actions">
                {!graceExceeded && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      !activeTicket ||
                      (activeTicket.status !== 'WAITING' && activeTicket.status !== 'LATE')
                    }
                    onClick={() => openReasonModal('late')}
                  >
                    Đánh dấu đến trễ
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    !activeTicket ||
                    !graceExceeded ||
                    (activeTicket.status !== 'WAITING' && activeTicket.status !== 'LATE')
                  }
                  onClick={() => openReasonModal('no-show')}
                >
                  No-show
                </Button>
              </div>
              {!activeTicket && (
                <p className="reception-checkin-step__text">
                  Check-in trước để phát hành số thứ tự, sau đó mới xử lý đến trễ hoặc
                  No-show cho phiếu đó.
                </p>
              )}
            </li>
          </ol>

              {checkInError && !confirmOpen && (
                <Alert tone="danger" title="Không thể check-in">
                  {checkInError}
                  {walkInSuggested && (
                    <>
                      {' '}
                      <Link to="/reception/walk-in">Tiếp nhận walk-in</Link>
                    </>
                  )}
                </Alert>
              )}

              {ticketError && !reasonAction && (
                <Alert tone="danger" title="Không thể cập nhật số thứ tự">
                  {ticketError}
                </Alert>
              )}

              <Button
                type="button"
                className="reception-checkin-main-action"
                disabled={!canConfirmCheckIn}
                onClick={handleOpenConfirm}
              >
                {checkInMutation.isPending ? 'Đang check-in…' : 'Xác nhận thao tác'}
              </Button>
              <p className="reception-checkin-panel__note">
                Hệ thống sẽ tránh cấp trùng số thứ tự khi bạn nhấn nhiều lần.
              </p>

              {activeTicket && (
                <div className="reception-checkin-ticket" aria-label="Sau check-in">
                  <h3 className="reception-checkin-ticket__title">SAU CHECK-IN</h3>
                  {alreadyCheckedIn && (
                    <Alert tone="info">Lịch hẹn đã được check-in trước đó.</Alert>
                  )}
                  <p className="reception-checkin-ticket__code">
                    {`Phiếu ${activeTicket.ticketCode} · ${activeTicket.status}${
                      activeTicket.position !== null
                        ? ` · Vị trí ${String(activeTicket.position).padStart(2, '0')}`
                        : ''
                    }`}
                  </p>
                  <p className="reception-checkin-ticket__room">
                    {ticketRoomName ?? 'Chưa xếp phòng'}
                  </p>
                  <div className="reception-checkin-ticket__actions">
                    <Button type="button" variant="outline" onClick={() => window.print()}>
                      In phiếu số thứ tự
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => navigate('/reception/queue-board')}>
                      Xem hàng đợi realtime
                    </Button>
                  </div>

                </div>
              )}
        </section>
      </div>

      {activeTicket && (
        <div className="reception-print-sheet" aria-hidden="true">
          <h2>Phiếu số thứ tự — MediBook</h2>
          <p>Số thứ tự: {activeTicket.ticketCode}</p>
          <p>Bệnh nhân: {patientLabel}</p>
          <p>Bác sĩ: {selectedAppointment?.doctorName ?? activeTicket.doctorName}</p>
          <p>Phòng: {ticketRoomName ?? 'Chưa xếp phòng'}</p>
          <p>
            Vị trí:{' '}
            {activeTicket.position !== null
              ? String(activeTicket.position).padStart(2, '0')
              : '—'}
          </p>
          <p>
            Thời gian check-in:{' '}
            {new Date(checkInResult?.checkedInAt ?? activeTicket.checkedInAt).toLocaleString(
              'vi-VN',
            )}
          </p>
        </div>
      )}

      <ConfirmModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Xác nhận check-in"
        confirmLabel="Xác nhận check-in"
        confirmLoading={checkInMutation.isPending}
        confirmDisabled={
          !selectedAppointment ||
          !isVerified ||
          !isManualVerified ||
          graceExceeded ||
          Boolean(activeTicket)
        }
        onConfirm={handleCheckIn}
        error={checkInError}
      >
        {selectedAppointment && (
          <div className="reception-checkin-confirm">
            <p className="reception-checkin-confirm__intro">
              Xác nhận phát hành số thứ tự cho lịch{' '}
              <strong>
                {selectedAppointment.appointmentCode ?? selectedAppointment.id}
              </strong>
              ?
            </p>
            <div className="reception-checkin-selected-wrap">
              <table className="reception-checkin-selected-table">
                <thead>
                  <tr>
                    <th scope="col">Bệnh nhân</th>
                    <th scope="col">Giờ hẹn</th>
                    <th scope="col">Bác sĩ / Phòng</th>
                    <th scope="col">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{patientLabel}</td>
                    <td>
                      {selectedAppointment.startTime}
                      {selectedAppointment.endTime
                        ? `–${selectedAppointment.endTime}`
                        : ''}
                    </td>
                    <td>
                      {selectedAppointment.doctorName ??
                            doctorNameById.get(selectedAppointment.doctorId) ??
                            'Bác sĩ'}
                      <span className="reception-checkin-table__sub">
                        {selectedAppointment.roomName ?? 'Chưa xếp phòng'}
                      </span>
                    </td>
                    <td>
                      <StatusBadge
                        label={STATUS_META[selectedAppointment.status].label}
                        tone={STATUS_META[selectedAppointment.status].tone}
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <PublishChecklist
              title="Xác minh danh tính và giờ hẹn"
              items={checklistItems}
              className="reception-checkin-checklist-embed"
            />

            <ul className="reception-checkin-confirm__checks">
              <li>
                ✓ Đã đối chiếu CCCD/BHYT của bệnh nhân
              </li>
              <li>✓ Đúng lịch hẹn và cơ sở khám</li>
            </ul>

            {isLateWithinGrace && (
              <Alert tone="warning" title="Bệnh nhân đến trễ">
                Đã qua giờ hẹn nhưng vẫn trong 15 phút grace. Hệ thống ghi nhận trạng thái
                LATE_WITHIN_GRACE và ưu tiên sau bệnh nhân đúng giờ.
              </Alert>
            )}

            <Alert tone="info" title="Lưu ý trạng thái lịch">
              Trạng thái CONFIRMED chỉ có nghĩa lịch đã được xác nhận, chưa đồng nghĩa
              WAITING trong hàng đợi. WAITING chỉ xuất hiện sau khi check-in phát hành số
              thứ tự.
            </Alert>

            <p className="reception-checkin-panel__note">
              Hệ thống sẽ tránh cấp trùng số thứ tự khi bạn nhấn nhiều lần.
            </p>
          </div>
        )}
      </ConfirmModal>

      <ConfirmModal
        open={reasonAction !== null}
        onClose={closeReasonModal}
        title={
          reasonAction === 'late'
            ? 'Đánh dấu bệnh nhân đến trễ'
            : 'Đánh dấu bệnh nhân không đến'
        }
        confirmLabel="Xác nhận"
        confirmVariant={reasonAction === 'no-show' ? 'danger' : 'primary'}
        confirmLoading={lateMutation.isPending || noShowMutation.isPending}
        onConfirm={handleReasonSubmit}
        error={reasonError ?? ticketError}
        reasonLabel="Lý do"
        reasonId="checkin-reason"
        reasonValue={reason}
        onReasonChange={(value) => {
          setReason(value);
          if (reasonError) setReasonError(null);
        }}
        reasonPlaceholder={
          reasonAction === 'late'
            ? 'VD: Bệnh nhân kẹt xe, đến muộn 10 phút'
            : 'VD: Bệnh nhân không có mặt khi gọi số'
        }
      >
        <p className="reception-checkin-confirm__intro">
          Phiếu{' '}
          <strong>{activeTicket?.ticketCode ?? ''}</strong>
          {selectedAppointment
            ? ` · ${patientLabel}`
            : ''}{' '}
          sẽ chuyển sang trạng thái{' '}
          <strong>{reasonAction === 'late' ? 'LATE' : 'NO_SHOW'}</strong>. Lý do bắt buộc
          nhập và được ghi nhận cùng thao tác này.
        </p>
      </ConfirmModal>
    </StaffShell>
  );
}
