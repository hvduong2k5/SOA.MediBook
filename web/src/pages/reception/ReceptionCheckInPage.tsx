import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { patientsApi } from '@/api/endpoints/patients';
import { queueApi } from '@/api/endpoints/queue';
import type { Appointment, AppointmentStatus, CheckIn, QueueTicket } from '@/api/types';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  PageHeader,
  RealtimeConnectionBadge,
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
  return [appointment.appointmentCode, appointment.patientName, appointment.patientId]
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
  const inFlightRef = useRef(false);

  const appointmentsQuery = useQuery({
    queryKey: ['reception', 'checkin', 'appointments', user?.branchId, date],
    queryFn: () => {
      const { from, to } = ictDayRange(date);
      return appointmentsApi.listAppointments({
        branchId: user?.branchId ?? undefined,
        from,
        to,
        page: 1,
        pageSize: 50,
      });
    },
    enabled: Boolean(user?.branchId && date),
  });

  const appointments = useMemo(
    () => appointmentsQuery.data?.items ?? [],
    [appointmentsQuery.data?.items],
  );

  const directMatches = useMemo(
    () => appointments.filter((appointment) => matchesSearch(appointment, search)),
    [appointments, search],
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
    if (!search) return appointments;
    if (directMatches.length > 0) return directMatches;
    return appointments.filter((appointment) => matchedPatientIds.has(appointment.patientId));
  }, [appointments, directMatches, matchedPatientIds, search]);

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
    setIdempotencyKey(generateUuid());
  }, [selectedId]);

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
            return;
          }
        } catch {
          // Không tải được check-in cũ: rơi xuống thông báo chung.
        }
        setCheckInError(
          'Lịch hẹn đã được check-in trước đó. Tải lại danh sách để xem phiếu số thứ tự.',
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
  };

  const handleResetSearch = () => {
    setSearchInput('');
    setSearch('');
  };

  const criteria = selectedAppointment
    ? [
        {
          key: 'patient',
          label: 'Đúng bệnh nhân',
          detail: 'Khớp hồ sơ trong lịch hẹn',
          ok: Boolean(selectedAppointment.patientId),
        },
        {
          key: 'schedule',
          label: 'Đúng lịch hẹn',
          detail: `${selectedAppointment.appointmentCode ?? selectedAppointment.id} · ${selectedAppointment.startTime}${selectedAppointment.endTime ? `–${selectedAppointment.endTime}` : ''}`,
          ok: selectedAppointment.scheduledDate === date,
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

      <section className="patient-panel reception-checkin-search" aria-label="Tìm lịch hẹn">
        <form className="reception-checkin-search__form" onSubmit={handleSearchSubmit}>
          <div className="reception-checkin-search__field">
            <label className="reception-checkin-search__label" htmlFor="checkin-search">
              Mã lịch / mã bệnh nhân / số điện thoại
            </label>
            <Input
              id="checkin-search"
              aria-label="Mã lịch / mã bệnh nhân / số điện thoại"
              placeholder="VD: AP-00128, BN-2026-0001, 0901234567"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>
          <div className="reception-checkin-search__field reception-checkin-search__field--date">
            <label className="reception-checkin-search__label" htmlFor="checkin-date">
              Ngày khám
            </label>
            <Input
              id="checkin-date"
              aria-label="Ngày khám"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value || todayLocalIso())}
            />
          </div>
          <div className="reception-checkin-search__actions">
            <Button type="submit">Tìm lịch</Button>
            {(search || searchInput) && (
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

      <div className="appointments-split reception-checkin-layout">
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
                    <th scope="col">Lịch hẹn</th>
                    <th scope="col">Bệnh nhân</th>
                    <th scope="col">Giờ hẹn</th>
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
                      >
                        <td>
                          <button
                            type="button"
                            className="reception-checkin-link"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedId(appointment.id)}
                          >
                            {appointment.appointmentCode ?? appointment.id}
                          </button>
                          <span className="reception-checkin-table__sub">
                            {appointment.doctorName ?? 'Bác sĩ'}
                          </span>
                        </td>
                        <td>
                          <strong>{appointment.patientName ?? 'Bệnh nhân'}</strong>
                        </td>
                        <td>
                          {appointment.startTime}
                          {appointment.endTime ? `–${appointment.endTime}` : ''}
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

        <section
          className="patient-panel reception-checkin-panel"
          aria-label="Xác minh & check-in"
        >
          <h2 className="patient-panel__title">Xác minh &amp; check-in</h2>

          {!selectedAppointment ? (
            <div className="reception-checkin-panel__locked">
              <p className="reception-checkin-panel__hint">
                Chọn một lịch hẹn để xác minh và check-in
              </p>
              <ul className="reception-checkin-criteria">
                {['Đúng bệnh nhân', 'Đúng lịch hẹn', 'Đúng cơ sở'].map((label) => (
                  <li key={label} className="reception-checkin-criteria__item">
                    <span className="reception-checkin-criteria__icon" aria-hidden="true">
                      ○
                    </span>
                    <span className="reception-checkin-criteria__label">{label}</span>
                  </li>
                ))}
              </ul>
              <Button type="button" disabled>
                Xác nhận check-in
              </Button>
            </div>
          ) : (
            <div className="reception-checkin-panel__body">
              <div className="reception-checkin-patient">
                <strong>{selectedAppointment.patientName ?? 'Bệnh nhân'}</strong>
                <span>{selectedAppointment.appointmentCode ?? selectedAppointment.id}</span>
                <span>
                  {selectedAppointment.doctorName ?? 'Bác sĩ'} ·{' '}
                  {selectedAppointment.roomName ?? 'Chưa xếp phòng'}
                </span>
              </div>

              <ul className="reception-checkin-criteria">
                {criteria.map((item) => (
                  <li
                    key={item.key}
                    className={
                      item.ok
                        ? 'reception-checkin-criteria__item reception-checkin-criteria__item--ok'
                        : 'reception-checkin-criteria__item reception-checkin-criteria__item--fail'
                    }
                  >
                    <span className="reception-checkin-criteria__icon" aria-hidden="true">
                      {item.ok ? '✓' : '!'}
                    </span>
                    <span className="reception-checkin-criteria__label">{item.label}</span>
                    <span className="reception-checkin-criteria__detail">{item.detail}</span>
                  </li>
                ))}
              </ul>

              <div className="reception-checkin-panel__status">
                {graceExceeded ? (
                  <StatusBadge label="Quá grace period" tone="danger" />
                ) : isLateWithinGrace ? (
                  <StatusBadge label="Trong grace period" tone="warning" />
                ) : isVerified ? (
                  <StatusBadge label="Sẵn sàng check-in" tone="success" />
                ) : (
                  <StatusBadge label="Cần kiểm tra lại" tone="warning" />
                )}
              </div>

              {graceExceeded && (
                <Alert tone="warning" title="Đã quá 15 phút grace period">
                  Bệnh nhân đến sau thời gian grace nên không thể check-in theo lịch.{' '}
                  <Link to="/reception/queue">Tiếp nhận walk-in</Link> để giữ chỗ trong hàng đợi.
                </Alert>
              )}

              {isLateWithinGrace && (
                <Alert tone="warning" title="Bệnh nhân đến trễ">
                  Đã qua giờ hẹn nhưng vẫn trong 15 phút grace. Có thể check-in; hệ thống ghi nhận
                  trạng thái LATE_WITHIN_GRACE và ưu tiên sau bệnh nhân đúng giờ.
                </Alert>
              )}

              {checkInError && (
                <Alert tone="danger" title="Không thể check-in">
                  {checkInError}
                  {walkInSuggested && (
                    <>
                      {' '}
                      <Link to="/reception/queue">Tiếp nhận walk-in</Link>
                    </>
                  )}
                </Alert>
              )}

              {ticketError && (
                <Alert tone="danger" title="Không thể cập nhật số thứ tự">
                  {ticketError}
                </Alert>
              )}

              <Button
                type="button"
                disabled={
                  !isVerified ||
                  graceExceeded ||
                  checkInMutation.isPending ||
                  Boolean(activeTicket)
                }
                onClick={handleCheckIn}
              >
                {checkInMutation.isPending ? 'Đang check-in…' : 'Xác nhận check-in'}
              </Button>
              <p className="reception-checkin-panel__note">
                Yêu cầu gửi kèm <code>Idempotency-Key</code> để tránh tạo trùng số thứ tự khi
                bấm nhiều lần.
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
                    {activeTicket.roomName ?? 'Chưa xếp phòng'}
                  </p>
                  <div className="reception-checkin-ticket__actions">
                    <Button type="button" variant="outline" onClick={() => window.print()}>
                      In phiếu số thứ tự
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => navigate('/reception/queue')}>
                      Xem hàng đợi realtime
                    </Button>
                  </div>

                  {(activeTicket.status === 'WAITING' || activeTicket.status === 'LATE') && (
                    <div className="reception-checkin-ticket__queue-actions">
                      {!graceExceeded && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setReason('');
                            setReasonError(null);
                            setReasonAction('late');
                          }}
                        >
                          Đánh dấu đến trễ
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!graceExceeded}
                        onClick={() => {
                          setReason('');
                          setReasonError(null);
                          setReasonAction('no-show');
                        }}
                      >
                        Đánh dấu không đến
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {activeTicket && (
        <div className="reception-print-sheet" aria-hidden="true">
          <h2>Phiếu số thứ tự — MediBook</h2>
          <p>Số thứ tự: {activeTicket.ticketCode}</p>
          <p>Bệnh nhân: {selectedAppointment?.patientName ?? 'Bệnh nhân'}</p>
          <p>Bác sĩ: {selectedAppointment?.doctorName ?? activeTicket.doctorName}</p>
          <p>Phòng: {activeTicket.roomName ?? 'Chưa xếp phòng'}</p>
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

      <Modal
        open={reasonAction !== null}
        title={
          reasonAction === 'late'
            ? 'Đánh dấu bệnh nhân đến trễ'
            : 'Đánh dấu bệnh nhân không đến'
        }
        onClose={closeReasonModal}
        footer={
          <>
            <Button type="button" variant="outline" onClick={closeReasonModal}>
              Hủy
            </Button>
            <Button
              type="button"
              onClick={handleReasonSubmit}
              disabled={lateMutation.isPending || noShowMutation.isPending}
            >
              Xác nhận
            </Button>
          </>
        }
      >
        <FormField id="checkin-reason" label="Lý do" required error={reasonError ?? undefined}>
          <Input
            id="checkin-reason"
            aria-label="Lý do"
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              reasonAction === 'late'
                ? 'VD: Bệnh nhân kẹt xe, đến muộn 10 phút'
                : 'VD: Bệnh nhân không có mặt khi gọi số'
            }
          />
        </FormField>
      </Modal>
    </StaffShell>
  );
}
