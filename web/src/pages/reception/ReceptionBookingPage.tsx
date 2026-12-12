import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import type {
  Appointment,
  PatientProfile,
  SlotAvailabilityItem,
  SlotReservation,
} from '@/api/types';
import {
  Alert,
  Button,
  DatePicker,
  EmptyState,
  ErrorState,
  FormField,
  PageHeader,
  RealtimeConnectionBadge,
  Select,
  Skeleton,
  StaffShell,
  StatusBadge,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { AffectedAppointmentsSection } from '@/components/schedule/AffectedAppointmentsSection';
import { ictDayRange, isValidSlot, mapBookingError, timeRangesOverlap } from '@/lib/booking';
import { generateUuid } from '@/lib/correlation';
import { usePageMeta } from '@/lib/seo';
import '../patient/PatientPages.css';

interface BookingLocationState {
  patient?: PatientProfile;
}

const ACTIVE_STATUSES = new Set(['PENDING', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS']);

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const [year, month, day] = iso.split('-');
  if (!year || !month || !day) return iso;
  return `${day}/${month}/${year}`;
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function ReceptionBookingPage() {
  usePageMeta('Đặt lịch tại quầy', 'Đặt lịch khám thay bệnh nhân đã xác minh tại quầy tiếp nhận.');

  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const patient = (location.state as BookingLocationState | null)?.patient;
  const branchId = user?.branchId ?? '';

  const [specialtyId, setSpecialtyId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedSlotId, setSelectedSlotId] = useState('');
  const [reservation, setReservation] = useState<SlotReservation | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [bookedAppointment, setBookedAppointment] = useState<Appointment | null>(null);

  const reserveIdemKeyRef = useRef<string>(generateUuid());
  const createIdemKeyRef = useRef<string>(generateUuid());
  const reserveBusyRef = useRef(false);

  const branchesQuery = useQuery({
    queryKey: ['catalog', 'branches', 'reception-booking'],
    queryFn: () => catalogApi.listBranches({ page: 1, pageSize: 50 }),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'reception-booking'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 50 }),
    enabled: Boolean(patient && branchId),
  });

  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', 'reception-booking', specialtyId, branchId],
    queryFn: () =>
      catalogApi.listDoctors({
        page: 1,
        pageSize: 50,
        specialtyId: specialtyId || undefined,
        branchId: branchId || undefined,
      }),
    enabled: Boolean(patient && branchId && specialtyId),
  });

  const slotsQuery = useQuery({
    queryKey: ['slots', 'availability', 'reception-booking', doctorId, specialtyId, selectedDate, branchId],
    queryFn: () =>
      appointmentsApi.getSlotAvailability({
        doctorId,
        fromDate: selectedDate,
        toDate: selectedDate,
        branchId: branchId || undefined,
        specialtyId: specialtyId || undefined,
      }),
    enabled: Boolean(patient && doctorId && selectedDate),
  });

  const duplicateQuery = useQuery({
    queryKey: ['appointments', 'reception-duplicate', patient?.id, selectedDate, branchId],
    queryFn: () => {
      const { from, to } = ictDayRange(selectedDate);
      return appointmentsApi.listAppointments({
        patientId: patient?.id,
        branchId: branchId || undefined,
        from,
        to,
        pageSize: 50,
      });
    },
    enabled: Boolean(patient && selectedDate),
  });

  useEffect(() => {
    if (!reservation) {
      setSecondsLeft(null);
      return;
    }

    const updateTimer = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(reservation.expiresAt).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(diff);
      if (diff === 0) {
        setReservation(null);
        setErrorText('Thời gian giữ chỗ đã hết hạn. Vui lòng chọn lại khung giờ.');
        void slotsQuery.refetch();
      }
    };

    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [reservation, slotsQuery]);

  const reserveMutation = useMutation({
    mutationFn: (slot: SlotAvailabilityItem) =>
      appointmentsApi.createSlotReservation(
        { slotId: slot.slotId, patientId: patient?.id ?? '' },
        reserveIdemKeyRef.current,
      ),
    onSuccess: (res) => {
      reserveBusyRef.current = false;
      setErrorText(null);
      setReservation(res.data);
      createIdemKeyRef.current = generateUuid();
    },
    onError: (err) => {
      reserveBusyRef.current = false;
      setErrorText(mapBookingError(err));
      setReservation(null);
      setSelectedSlotId('');
      reserveIdemKeyRef.current = generateUuid();
      void slotsQuery.refetch();
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      appointmentsApi.createAppointment(
        {
          slotId: reservation?.slotId ?? '',
          patientId: patient?.id ?? '',
          reservationId: reservation?.reservationId,
          source: 'RECEPTION',
        },
        createIdemKeyRef.current,
      ),
    onSuccess: (res) => {
      reserveBusyRef.current = false;
      setErrorText(null);
      setBookedAppointment(res.data);
      setReservation(null);
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    },
    onError: (err) => {
      reserveBusyRef.current = false;
      setErrorText(mapBookingError(err));
      setReservation(null);
      setSelectedSlotId('');
      createIdemKeyRef.current = generateUuid();
      void slotsQuery.refetch();
    },
  });

  const branchName =
    branchesQuery.data?.items.find((branch) => branch.id === branchId)?.name ??
    'Cơ sở được phân công';

  const specialties = useMemo(
    () => (specialtiesQuery.data?.items ?? []).filter((item) => item.status === 'ACTIVE'),
    [specialtiesQuery.data],
  );
  const doctors = useMemo(
    () => (doctorsQuery.data?.items ?? []).filter((item) => item.status === 'ACTIVE'),
    [doctorsQuery.data],
  );
  const slots = slotsQuery.data?.items ?? [];
  const selectedSpecialty = specialties.find((item) => item.id === specialtyId);
  const selectedDoctor = doctors.find((item) => item.id === doctorId);
  const selectedSlot = slots.find((slot) => slot.slotId === selectedSlotId);
  const remainingInDay = slots.reduce(
    (total, slot) => total + (slot.status === 'AVAILABLE' ? slot.remaining : 0),
    0,
  );

  const duplicateAppointments = (duplicateQuery.data?.items ?? []).filter((appointment) => {
    if (!ACTIVE_STATUSES.has(appointment.status)) return false;
    if (selectedSlot) {
      if (appointment.endTime) {
        return timeRangesOverlap(
          appointment.startTime,
          appointment.endTime,
          selectedSlot.startTime,
          selectedSlot.endTime,
        );
      }
      // Contract không trả endTime; coi là trùng nếu giờ bắt đầu lịch cũ rơi vào slot mới.
      return (
        appointment.startTime >= selectedSlot.startTime &&
        appointment.startTime < selectedSlot.endTime
      );
    }
    return true;
  });

  const canConfirm =
    Boolean(patient) &&
    Boolean(reservation) &&
    reservation?.status === 'HELD' &&
    secondsLeft !== null &&
    secondsLeft > 0 &&
    !createMutation.isPending &&
    !bookedAppointment;

  if (!user) return null;

  const navItems = getNavItemsForRole(user, '/reception/patients');

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleSelectSlot = (slot: SlotAvailabilityItem) => {
    if (reserveBusyRef.current || !isValidSlot(slot)) return;
    if (selectedSlotId === slot.slotId && reservation) return;

    setSelectedSlotId(slot.slotId);
    setReservation(null);
    setErrorText(null);
    reserveBusyRef.current = true;
    reserveIdemKeyRef.current = generateUuid();
    reserveMutation.mutate(slot);
  };

  const handleConfirm = () => {
    if (!canConfirm || reserveBusyRef.current) return;
    reserveBusyRef.current = true;
    createMutation.mutate();
  };

  const handlePrint = () => {
    window.print();
  };

  const handleReset = () => {
    setBookedAppointment(null);
    setReservation(null);
    setSelectedSlotId('');
    setSelectedDate('');
    setSpecialtyId('');
    setDoctorId('');
    setErrorText(null);
    reserveBusyRef.current = false;
    createIdemKeyRef.current = generateUuid();
    reserveIdemKeyRef.current = generateUuid();
  };

  const topbarRight = (
    <div className="patient-header-actions">
      <RealtimeConnectionBadge status={realtimeStatus} lastSyncAt={lastSyncAt} />
    </div>
  );

  const summaryNote = !patient
    ? 'Không thể xác nhận khi thiếu patientId. Hãy quay lại danh sách bệnh nhân và chọn bệnh nhân đã xác minh.'
    : !reservation
      ? 'Chọn một khung giờ để giữ chỗ trong 5 phút trước khi xác nhận.'
      : `Tạm giữ nguyên tử đến ${formatCountdown(secondsLeft ?? 0)}.`;

  return (
    <StaffShell
      roleLabel={user ? getStaffRoleLabel(user) : 'Quầy tiếp đón'}
      pageTitle="Đặt lịch tại quầy"
      navItems={navItems}
      user={user}
      onLogout={handleLogout}
      topbarRight={topbarRight}
    >
      <PageHeader
        title="Đặt lịch tại quầy"
        breadcrumbs={[
          { label: 'Tiếp nhận', href: '/reception/queue' },
          { label: 'Đặt lịch tại quầy' },
        ]}
        actions={
          <Button type="button" variant="outline" onClick={handleConfirm} disabled={!canConfirm}>
            + Tạo lịch
          </Button>
        }
      />

      {errorText && (
        <div className="auth-card__alert">
          <Alert tone="danger">{errorText}</Alert>
        </div>
      )}

      <div className="reception-booking-grid">
        <section className="patient-panel reception-booking-card" aria-label="1. Bệnh nhân">
          <h2 className="reception-booking-card__title">1. Bệnh nhân</h2>
          {!patient ? (
            <div className="reception-booking-locked">
              <Alert tone="warning" title="Chưa thể tra cứu">
                Cần patientId từ màn tra cứu bệnh nhân để bắt đầu đặt lịch.
              </Alert>
              <Button type="button" onClick={() => navigate('/reception/patients')}>
                Quay lại danh sách bệnh nhân
              </Button>
            </div>
          ) : (
            <div className="reception-booking-patient">
              <div className="reception-verify-header">
                <span className="reception-avatar reception-avatar--lg">
                  {getInitials(patient.fullName)}
                </span>
                <div>
                  <div className="reception-verify-header__name">{patient.fullName}</div>
                  <StatusBadge label="Đã xác minh" tone="success" />
                </div>
              </div>
              <div className="reception-kv-list">
                <div className="reception-kv">
                  <span>Mã bệnh nhân</span>
                  <strong>{patient.patientCode}</strong>
                </div>
                <div className="reception-kv">
                  <span>Ngày sinh</span>
                  <strong>{formatDate(patient.dateOfBirth)}</strong>
                </div>
                <div className="reception-kv">
                  <span>Giới tính</span>
                  <strong>
                    {patient.gender === 'MALE'
                      ? 'Nam'
                      : patient.gender === 'FEMALE'
                        ? 'Nữ'
                        : patient.gender === 'OTHER'
                          ? 'Khác'
                          : '—'}
                  </strong>
                </div>
                <div className="reception-kv">
                  <span>Số điện thoại</span>
                  <strong>{patient.phone ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Địa chỉ</span>
                  <strong>{patient.address ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Cơ sở xử lý</span>
                  <strong>{branchName}</strong>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate('/reception/patients')}
              >
                Thay đổi bệnh nhân
              </Button>
            </div>
          )}
        </section>

        <section className="patient-panel reception-booking-card" aria-label="2. Chọn dịch vụ và thời gian">
          <h2 className="reception-booking-card__title">2. Chọn dịch vụ và thời gian</h2>

          <FormField id="booking-branch" label="Cơ sở">
            <div className="reception-booking-readonly" id="booking-branch">
              <span>🔒 {branchName}</span>
              <StatusBadge label="SCOPED" tone="info" />
            </div>
          </FormField>

          <FormField id="booking-specialty" label="Chuyên khoa">
            <Select
              id="booking-specialty"
              aria-label="Chuyên khoa"
              placeholder="Chọn chuyên khoa"
              value={specialtyId}
              disabled={!patient || !branchId}
              options={specialties.map((item) => ({ value: item.id, label: item.name }))}
              onChange={(event) => {
                setSpecialtyId(event.target.value);
                setDoctorId('');
                setSelectedDate('');
                setSelectedSlotId('');
                setReservation(null);
                setErrorText(null);
              }}
            />
          </FormField>

          <FormField id="booking-doctor" label="Bác sĩ">
            <Select
              id="booking-doctor"
              aria-label="Bác sĩ"
              placeholder={doctorsQuery.isLoading ? 'Đang tải bác sĩ…' : 'Chọn bác sĩ'}
              value={doctorId}
              disabled={!specialtyId || doctorsQuery.isLoading}
              options={doctors.map((item) => ({ value: item.id, label: item.fullName }))}
              onChange={(event) => {
                setDoctorId(event.target.value);
                setSelectedDate('');
                setSelectedSlotId('');
                setReservation(null);
                setErrorText(null);
              }}
            />
          </FormField>

          <FormField id="booking-date" label="Ngày khám">
            <DatePicker
              id="booking-date"
              aria-label="Ngày khám"
              min={todayIso()}
              value={selectedDate}
              disabled={!doctorId}
              onChange={(event) => {
                setSelectedDate(event.target.value);
                setSelectedSlotId('');
                setReservation(null);
                setErrorText(null);
              }}
            />
          </FormField>

          <div className="reception-booking-slots">
            <div className="reception-booking-slots__head">
              <span>Khung giờ còn chỗ</span>
              {selectedSlot ? (
                <span className="reception-booking-capacity">
                  Còn {selectedSlot.remaining} chỗ trong khung giờ đã chọn
                </span>
              ) : (
                slots.length > 0 && (
                  <span className="reception-booking-capacity">
                    Còn {remainingInDay} chỗ trong ngày
                  </span>
                )
              )}
            </div>

            {!doctorId || !selectedDate ? (
              <p className="reception-booking-hint">Chọn bác sĩ và ngày để xem khung giờ.</p>
            ) : slotsQuery.isLoading ? (
              <div className="reception-booking-slot-grid" aria-busy="true">
                <Skeleton height={44} />
                <Skeleton height={44} />
                <Skeleton height={44} />
              </div>
            ) : slotsQuery.isError ? (
              <ErrorState
                title="Không tải được khung giờ"
                description="Vui lòng thử lại."
                onRetry={() => void slotsQuery.refetch()}
              />
            ) : slots.length === 0 ? (
              <EmptyState
                title="Chưa có khung giờ"
                description="Bác sĩ chưa có khung giờ trống trong ngày đã chọn."
              />
            ) : (
              <div className="reception-booking-slot-grid">
                {slots.map((slot) => {
                  const available = isValidSlot(slot);
                  const active = slot.slotId === selectedSlotId;
                  return (
                    <button
                      key={slot.slotId}
                      type="button"
                      className={`reception-slot-chip ${active ? 'reception-slot-chip--active' : ''}`.trim()}
                      disabled={!available || createMutation.isPending}
                      aria-pressed={active}
                      onClick={() => handleSelectSlot(slot)}
                    >
                      <strong>{slot.startTime}</strong>
                      <span>{available ? `Còn ${slot.remaining} chỗ` : 'Đã kín'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="patient-panel reception-booking-card" aria-label="3. Xác nhận">
          <h2 className="reception-booking-card__title">3. Xác nhận</h2>

          {bookedAppointment ? (
            <div className="reception-booking-success">
              <StatusBadge label="Đã tạo lịch hẹn" tone="success" />
              <p className="reception-booking-code">
                Mã lịch: <strong>{bookedAppointment.appointmentCode ?? bookedAppointment.id}</strong>
              </p>
              <div className="reception-kv-list">
                <div className="reception-kv">
                  <span>Bệnh nhân</span>
                  <strong>{bookedAppointment.patientName ?? patient?.fullName ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Bác sĩ</span>
                  <strong>{bookedAppointment.doctorName ?? '—'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Thời gian</span>
                  <strong>
                    {formatDate(bookedAppointment.scheduledDate)} · {bookedAppointment.startTime}
                    {bookedAppointment.endTime ? `–${bookedAppointment.endTime}` : ''}
                  </strong>
                </div>
                <div className="reception-kv">
                  <span>Cơ sở</span>
                  <strong>{bookedAppointment.branchName ?? branchName}</strong>
                </div>
              </div>
              <Button type="button" variant="outline" onClick={handlePrint}>
                In phiếu
              </Button>
              <Button
                type="button"
                onClick={() =>
                  navigate(
                    `/reception/queue?appointmentId=${bookedAppointment.id}&patientId=${bookedAppointment.patientId}`,
                  )
                }
              >
                Sang bảng điều phối
              </Button>
              <Button type="button" variant="outline" onClick={handleReset}>
                Đặt lịch khác
              </Button>
            </div>
          ) : (
            <>
              <div className="reception-kv-list">
                <div className="reception-kv">
                  <span>Bệnh nhân</span>
                  <strong>{patient?.fullName ?? 'Chưa có patientId'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Cơ sở</span>
                  <strong>{branchName}</strong>
                </div>
                <div className="reception-kv">
                  <span>Chuyên khoa</span>
                  <strong>{selectedSpecialty?.name ?? 'Chưa chọn'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Bác sĩ</span>
                  <strong>{selectedDoctor?.fullName ?? 'Chưa chọn'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Ngày khám</span>
                  <strong>{selectedDate ? formatDate(selectedDate) : 'Chưa chọn'}</strong>
                </div>
                <div className="reception-kv">
                  <span>Khung giờ</span>
                  <strong>
                    {selectedSlot ? `${selectedSlot.startTime} – ${selectedSlot.endTime}` : 'Chưa chọn'}
                  </strong>
                </div>
              </div>

              {duplicateAppointments.length > 0 && (
                <Alert tone="warning" title="Bệnh nhân đã có lịch trùng giờ">
                  {duplicateAppointments
                    .map(
                      (appointment) =>
                        `${appointment.startTime}${appointment.endTime ? `–${appointment.endTime}` : ''} (${appointment.doctorName ?? 'bác sĩ'})`,
                    )
                    .join(', ')}
                  . Kiểm tra lại trước khi tạo lịch.
                </Alert>
              )}

              <p className="reception-booking-note" role="status">
                ⓘ {summaryNote}
              </p>

              <Button type="button" onClick={handleConfirm} disabled={!canConfirm}>
                Xác nhận lịch
              </Button>
            </>
          )}
        </section>
      </div>

      {user.permissions.includes('appointment.read.all') ? (
        <AffectedAppointmentsSection
          branchId={branchId || undefined}
          canManage={user.permissions.includes('appointment.manage')}
          allowCancelAction
          title="Lịch hẹn bị ảnh hưởng do đổi/hủy ca (Chi nhánh)"
        />
      ) : null}

      {bookedAppointment && (
        <div className="reception-print-sheet" aria-hidden="true">
          <h2>Phiếu đặt lịch — MediBook</h2>
          <p>Mã lịch: {bookedAppointment.appointmentCode ?? bookedAppointment.id}</p>
          <p>Bệnh nhân: {bookedAppointment.patientName ?? patient?.fullName}</p>
          <p>
            Thời gian: {formatDate(bookedAppointment.scheduledDate)} · {bookedAppointment.startTime}
            {bookedAppointment.endTime ? `–${bookedAppointment.endTime}` : ''}
          </p>
          <p>Bác sĩ: {bookedAppointment.doctorName}</p>
          <p>Cơ sở: {bookedAppointment.branchName ?? branchName}</p>
        </div>
      )}
    </StaffShell>
  );
}
