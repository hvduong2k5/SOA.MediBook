import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { patientsApi } from '@/api/endpoints/patients';
import type { Appointment, AppointmentStatus } from '@/api/types';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  RealtimeConnectionBadge,
  Skeleton,
  StaffShell,
  StatusBadge,
  type BadgeTone,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { ictDayRange } from '@/lib/booking';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

const STATUS_META: Record<AppointmentStatus, { label: string; tone: BadgeTone }> = {
  PENDING: { label: 'Chờ xác nhận', tone: 'warning' },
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
  const { status: realtimeStatus, lastSyncAt } = useRealtime();

  const [date, setDate] = useState(todayLocalIso);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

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

  const navItems = user ? getNavItemsForRole(user, location.pathname) : [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const topbarRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
      <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
        Đăng xuất
      </Button>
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
          detail: `${selectedAppointment.appointmentCode ?? selectedAppointment.id} · ${selectedAppointment.startTime}–${selectedAppointment.endTime}`,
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
      roleLabel="Quầy tiếp đón"
      contextLabel="Cơ sở: Đà Nẵng"
      navItems={navItems}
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
                          {appointment.startTime}–{appointment.endTime}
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
                {isVerified ? (
                  <StatusBadge label="Sẵn sàng check-in" tone="success" />
                ) : (
                  <StatusBadge label="Cần kiểm tra lại" tone="warning" />
                )}
              </div>

              <Button type="button" disabled={!isVerified}>
                Xác nhận check-in
              </Button>
            </div>
          )}
        </section>
      </div>
    </StaffShell>
  );
}
