import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';
import { catalogApi } from '@/api/endpoints/catalog';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { notificationsApi } from '@/api/endpoints/notifications';
import type { Appointment, SlotAvailabilityItem, SlotReservation } from '@/api/types';
import { generateUuid } from '@/lib/correlation';
import {
  Alert,
  Button,
  DatePicker,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  PageHeader,
  PatientShell,
  RealtimeConnectionBadge,
  Skeleton,
  StatusBadge,
  TimeSlotGrid,
} from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getNavItemsForRole } from '@/features/auth/roles';
import { useRealtime } from '@/features/realtime/RealtimeContext';
import { usePageMeta } from '@/lib/seo';
import './PatientPages.css';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function mapBookingError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'SLOT_ALREADY_BOOKED':
        return 'Khung giờ này vừa được người khác đặt. Vui lòng chọn khung giờ khác.';
      case 'RESERVATION_EXPIRED':
        return 'Thời gian giữ chỗ đã hết hạn. Vui lòng chọn lại khung giờ.';
      case 'VALIDATION_ERROR':
        return err.message || 'Thông tin đặt lịch chưa hợp lệ.';
      default:
        return 'Không thể hoàn tất đặt lịch. Vui lòng thử lại.';
    }
  }
  return 'Đã có lỗi kết nối. Vui lòng thử lại.';
}

const STEPS = [
  { num: 1, label: 'Chuyên khoa' },
  { num: 2, label: 'Bác sĩ' },
  { num: 3, label: 'Ngày & giờ' },
  { num: 4, label: 'Xác nhận' },
] as const;

export function BookAppointmentPage() {
  usePageMeta('Đặt lịch khám', 'Đặt lịch khám bệnh online theo chuyên khoa, bác sĩ và khung giờ.');

  const { user, logout } = useAuth();
  const { status: realtimeStatus, lastSyncAt } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();

  const deepDoctorId = searchParams.get('doctorId') ?? '';
  const deepSpecialtyId = searchParams.get('specialtyId') ?? '';
  const deepDate = searchParams.get('date') ?? '';

  const [step, setStep] = useState<number>(deepDoctorId ? 3 : deepSpecialtyId ? 2 : 1);
  const [specialtyId, setSpecialtyId] = useState(deepSpecialtyId);
  const [doctorId, setDoctorId] = useState(deepDoctorId);
  const [selectedDate, setSelectedDate] = useState(deepDate || todayIso());
  const [selectedSlotId, setSelectedSlotId] = useState('');
  const [reason, setReason] = useState('');

  const [reservation, setReservation] = useState<SlotReservation | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [bookedAppointment, setBookedAppointment] = useState<Appointment | null>(null);

  const reserveIdemKeyRef = useRef<string>(generateUuid());
  const convertIdemKeyRef = useRef<string>(generateUuid());

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'booking'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 50 }),
  });

  const deepDoctorQuery = useQuery({
    queryKey: ['catalog', 'doctor', deepDoctorId],
    queryFn: () => catalogApi.getDoctor(deepDoctorId),
    enabled: Boolean(deepDoctorId),
  });

  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', 'booking', specialtyId],
    queryFn: () =>
      catalogApi.listDoctors({
        page: 1,
        pageSize: 50,
        specialtyId: specialtyId || undefined,
      }),
  });

  const availabilityQuery = useQuery({
    queryKey: ['catalog', 'availability', 'booking', doctorId, selectedDate],
    queryFn: () =>
      catalogApi.getProviderAvailability({
        doctorId,
        fromDate: selectedDate,
        toDate: selectedDate,
      }),
    enabled: Boolean(doctorId && selectedDate),
  });

  const slotsQuery = useQuery({
    queryKey: ['slots', 'availability', doctorId, selectedDate],
    queryFn: () => appointmentsApi.getSlotAvailability({ doctorId, date: selectedDate }),
    enabled: Boolean(doctorId && selectedDate),
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'me'],
    queryFn: () => notificationsApi.listMyNotifications({ page: 1, pageSize: 10 }),
    enabled: Boolean(user),
  });

  useEffect(() => {
    const doc = deepDoctorQuery.data?.data;
    if (doc && !specialtyId && doc.specialtyIds[0]) {
      setSpecialtyId(doc.specialtyIds[0]);
    }
  }, [deepDoctorQuery.data, specialtyId]);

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
        setConfirmOpen(false);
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
        {
          slotId: slot.slotId,
          doctorId: slot.doctorId,
          date: slot.date,
        },
        reserveIdemKeyRef.current,
      ),
    onSuccess: (res) => {
      setErrorText(null);
      setReservation(res.data);
      convertIdemKeyRef.current = generateUuid();
      setStep(4);
    },
    onError: (err) => {
      setErrorText(mapBookingError(err));
      setReservation(null);
      setSelectedSlotId('');
      reserveIdemKeyRef.current = generateUuid();
      void slotsQuery.refetch();
    },
  });

  const convertMutation = useMutation({
    mutationFn: (resId: string) =>
      appointmentsApi.convertSlotReservation(
        resId,
        { reason: reason.trim() || undefined },
        convertIdemKeyRef.current,
      ),
    onSuccess: (res) => {
      setErrorText(null);
      setConfirmOpen(false);
      setBookedAppointment(res.data);
      setReservation(null);
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    },
    onError: (err) => {
      setConfirmOpen(false);
      setErrorText(mapBookingError(err));
      if (
        err instanceof ApiError &&
        (err.code === 'SLOT_ALREADY_BOOKED' || err.code === 'RESERVATION_EXPIRED')
      ) {
        setReservation(null);
        setSelectedSlotId('');
        setStep(3);
        void slotsQuery.refetch();
      }
    },
  });

  if (!user) return null;

  const navItems = getNavItemsForRole(user, location.pathname);
  const unreadCount = (notificationsQuery.data?.items ?? []).filter((n) => !n.isRead).length;

  const specialties = (specialtiesQuery.data?.items ?? []).filter((s) => s.status === 'ACTIVE');
  const doctors = (doctorsQuery.data?.items ?? []).filter((d) => d.status === 'ACTIVE');
  const slots = slotsQuery.data?.items ?? [];

  const selectedSpecialty = specialties.find((s) => s.id === specialtyId);
  const selectedDoctor =
    doctors.find((d) => d.id === doctorId) ??
    (deepDoctorQuery.data?.data?.id === doctorId ? deepDoctorQuery.data.data : undefined);
  const selectedSlot = slots.find((s) => s.slotId === selectedSlotId);

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleReserveAndNext = () => {
    if (!selectedSlot) return;
    setErrorText(null);
    reserveIdemKeyRef.current = generateUuid();
    reserveMutation.mutate(selectedSlot);
  };

  const handleConfirmBooking = () => {
    if (!reservation || convertMutation.isPending) return;
    convertMutation.mutate(reservation.reservationId);
  };

  const handleResetWizard = () => {
    setBookedAppointment(null);
    setReservation(null);
    setSelectedSlotId('');
    setReason('');
    setErrorText(null);
    setStep(1);
  };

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

  return (
    <PatientShell navItems={navItems} headerRight={headerRight}>
      <PageHeader
        title="Đặt lịch khám online"
        subtitle="Chọn chuyên khoa, bác sĩ và thời gian khám phù hợp"
        breadcrumbs={[
          { label: 'Trang chủ', href: '/patient/dashboard' },
          { label: 'Đặt lịch khám trực tuyến' },
        ]}
      />

      {errorText && (
        <div className="auth-card__alert">
          <Alert tone="danger">{errorText}</Alert>
        </div>
      )}

      {bookedAppointment ? (
        <section className="patient-panel" aria-label="Đặt lịch thành công">
          <Alert tone="success">
            Đặt lịch thành công! Mã lịch hẹn: <strong>{bookedAppointment.id}</strong>
          </Alert>
          <div className="wizard-summary">
            <div className="wizard-summary__row">
              <span>Bác sĩ</span>
              <strong>{bookedAppointment.doctorName}</strong>
            </div>
            <div className="wizard-summary__row">
              <span>Thời gian</span>
              <strong>
                {bookedAppointment.scheduledDate} · {bookedAppointment.startTime} –{' '}
                {bookedAppointment.endTime}
              </strong>
            </div>
            <div className="wizard-summary__row">
              <span>Trạng thái</span>
              <StatusBadge label="Đã xác nhận" tone="success" />
            </div>
          </div>
          <div className="wizard-actions">
            <Link to="/patient/dashboard">
              <Button>Về Dashboard</Button>
            </Link>
            <Button variant="outline" onClick={handleResetWizard}>
              Đặt lịch mới
            </Button>
          </div>
        </section>
      ) : (
        <>
          <div className="wizard-stepper-card">
            <ol className="wizard-stepper-track" aria-label="Các bước đặt lịch">
              {STEPS.map((s, idx) => {
                const stateClass =
                  step === s.num
                    ? 'wizard-stepper-item--active'
                    : step > s.num
                      ? 'wizard-stepper-item--done'
                      : '';
                return (
                  <Fragment key={s.num}>
                    <li className={`wizard-stepper-item ${stateClass}`.trim()}>
                      <span className="wizard-stepper-circle">{s.num}</span>
                      <span>{s.label}</span>
                    </li>
                    {idx < STEPS.length - 1 && (
                      <li
                        aria-hidden="true"
                        className={`wizard-stepper-line ${step > s.num ? 'wizard-stepper-line--done' : ''}`.trim()}
                      />
                    )}
                  </Fragment>
                );
              })}
            </ol>
          </div>

          <div className="booking-layout">
            <div>
              {step === 1 && (
                <section className="patient-panel" aria-label="Bước 1: Chọn chuyên khoa">
                  <h2 className="patient-panel__title">Chọn chuyên khoa</h2>
                  {specialtiesQuery.isLoading && <Skeleton height="120px" />}
                  {specialtiesQuery.isError && (
                    <ErrorState
                      title="Không thể tải chuyên khoa"
                      onRetry={() => void specialtiesQuery.refetch()}
                    />
                  )}
                  {specialtiesQuery.isSuccess && specialties.length === 0 && (
                    <EmptyState title="Chưa có chuyên khoa nào" />
                  )}
                  {specialtiesQuery.isSuccess && specialties.length > 0 && (
                    <div className="wizard-option-grid">
                      {specialties.map((item) => {
                        const selected = item.id === specialtyId;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setSpecialtyId(item.id);
                              setDoctorId('');
                              setSelectedSlotId('');
                              setReservation(null);
                            }}
                            className={`wizard-option-card ${selected ? 'wizard-option-card--selected' : ''}`.trim()}
                          >
                            <strong>{item.name}</strong>
                            <span className="patient-list-item__meta">{item.description}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="wizard-actions">
                    <span />
                    <Button disabled={!specialtyId} onClick={() => setStep(2)}>
                      Tiếp tục: Chọn bác sĩ
                    </Button>
                  </div>
                </section>
              )}

              {step === 2 && (
                <section className="patient-panel" aria-label="Bước 2: Chọn bác sĩ">
                  <h2 className="patient-panel__title">Chọn bác sĩ</h2>
                  {doctorsQuery.isLoading && <Skeleton height="120px" />}
                  {doctorsQuery.isError && (
                    <ErrorState
                      title="Không thể tải danh sách bác sĩ"
                      onRetry={() => void doctorsQuery.refetch()}
                    />
                  )}
                  {doctorsQuery.isSuccess && doctors.length === 0 && (
                    <EmptyState title="Chưa có bác sĩ cho chuyên khoa này" />
                  )}
                  {doctorsQuery.isSuccess && doctors.length > 0 && (
                    <div className="wizard-option-grid">
                      {doctors.map((doc) => {
                        const selected = doc.id === doctorId;
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() => {
                              setDoctorId(doc.id);
                              setSelectedSlotId('');
                              setReservation(null);
                            }}
                            className={`wizard-option-card ${selected ? 'wizard-option-card--selected' : ''}`.trim()}
                          >
                            <strong>{doc.fullName}</strong>
                            <span className="patient-list-item__meta">
                              {doc.title ?? 'Bác sĩ'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="wizard-actions">
                    <Button variant="outline" onClick={() => setStep(1)}>
                      Quay lại
                    </Button>
                    <Button disabled={!doctorId} onClick={() => setStep(3)}>
                      Tiếp tục: Chọn ngày & giờ
                    </Button>
                  </div>
                </section>
              )}

              {step === 3 && (
                <section className="patient-panel" aria-label="Bước 3: Chọn ngày và khung giờ">
                  <div className="booking-context-bar">
                    <span>Chuyên khoa: {selectedSpecialty?.name ?? '—'}</span>
                    <span>•</span>
                    <span>Bác sĩ: {selectedDoctor?.fullName ?? '—'}</span>
                  </div>

                  <h2 className="patient-panel__title">
                    Chọn ngày & khung giờ — {selectedDoctor?.fullName ?? 'Bác sĩ'}
                  </h2>

                  <FormField id="booking-date" label="Ngày khám">
                    <DatePicker
                      id="booking-date"
                      value={selectedDate}
                      onChange={(e) => {
                        setSelectedDate(e.target.value || todayIso());
                        setSelectedSlotId('');
                        setReservation(null);
                      }}
                    />
                  </FormField>

                  {availabilityQuery.isSuccess && availabilityQuery.data.items.length > 0 && (
                    <p className="patient-list-item__meta">
                      Phòng khám dự kiến: {availabilityQuery.data.items[0]?.roomName ?? 'Phòng khám'}
                    </p>
                  )}

                  {slotsQuery.isLoading && <Skeleton height="100px" />}
                  {slotsQuery.isError && (
                    <ErrorState
                      title="Không thể tải khung giờ"
                      onRetry={() => void slotsQuery.refetch()}
                    />
                  )}
                  {slotsQuery.isSuccess && slots.length === 0 && (
                    <EmptyState title="Không có khung giờ trống trong ngày này" />
                  )}
                  {slotsQuery.isSuccess && slots.length > 0 && (
                    <TimeSlotGrid
                      selectedId={selectedSlotId}
                      onSelect={(id) => {
                        setSelectedSlotId(id);
                        setErrorText(null);
                      }}
                      slots={slots.map((s) => ({
                        id: s.slotId,
                        label: `${s.startTime} – ${s.endTime}`,
                        remaining: s.remaining,
                        disabled: s.status !== 'AVAILABLE' || s.remaining <= 0,
                      }))}
                    />
                  )}

                  <div className="booking-guidance">
                    Hệ thống chỉ hiển thị các khung giờ khả dụng. Vui lòng có mặt trước 15 phút để
                    check-in.
                  </div>

                  <div className="wizard-actions">
                    <Button variant="outline" onClick={() => setStep(2)}>
                      Quay lại
                    </Button>
                    <Button
                      disabled={!selectedSlotId || reserveMutation.isPending}
                      loading={reserveMutation.isPending}
                      onClick={handleReserveAndNext}
                    >
                      Giữ chỗ & Tiếp tục
                    </Button>
                  </div>
                </section>
              )}

              {step === 4 && (
                <section className="patient-panel" aria-label="Bước 4: Xác nhận đặt lịch">
                  <div className="patient-panel__head">
                    <h2 className="patient-panel__title">Xác nhận đặt lịch</h2>
                    {secondsLeft !== null && (
                      <StatusBadge
                        label={`Giữ chỗ còn ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`}
                        tone={secondsLeft < 60 ? 'warning' : 'info'}
                      />
                    )}
                  </div>

                  <FormField id="booking-reason" label="Lý do khám / Triệu chứng (tùy chọn)">
                    <Input
                      id="booking-reason"
                      placeholder="Ví dụ: Khám định kỳ, đau đầu..."
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </FormField>

                  <div className="wizard-actions">
                    <Button variant="outline" onClick={() => setStep(3)}>
                      Chọn lại giờ
                    </Button>
                    <Button
                      disabled={!reservation || convertMutation.isPending}
                      loading={convertMutation.isPending}
                      onClick={() => setConfirmOpen(true)}
                    >
                      Xác nhận đặt lịch
                    </Button>
                  </div>
                </section>
              )}
            </div>

            <aside className="booking-summary-card" aria-label="Tóm tắt đặt lịch">
              <h2 className="booking-summary-card__title">Tóm tắt đặt lịch</h2>

              <div className="booking-summary-block">
                <span className="booking-summary-block__label">Chuyên khoa & Bác sĩ</span>
                <span className="booking-summary-block__value">
                  {selectedSpecialty?.name ?? 'Chưa chọn chuyên khoa'}
                </span>
                <span className="patient-list-item__meta">
                  {selectedDoctor?.fullName ?? 'Chưa chọn bác sĩ'}
                </span>
              </div>

              <div className="booking-summary-block">
                <span className="booking-summary-block__label">Ngày & Khung giờ</span>
                <span className="booking-summary-block__value">
                  {reservation
                    ? `${reservation.date} · ${reservation.startTime} – ${reservation.endTime}`
                    : selectedSlot
                      ? `${selectedDate} · ${selectedSlot.startTime} – ${selectedSlot.endTime}`
                      : `${selectedDate} · Chưa chọn giờ`}
                </span>
              </div>

              {selectedSlot?.priceVnd !== undefined && (
                <div className="wizard-summary__row">
                  <span>Chi phí khám dự kiến</span>
                  <strong>{selectedSlot.priceVnd.toLocaleString('vi-VN')} đ</strong>
                </div>
              )}

              {reservation && secondsLeft !== null && (
                <div className="booking-timer-box">
                  <span className="booking-summary-block__label">Thời gian giữ chỗ còn lại</span>
                  <div className="booking-timer-box__time">
                    {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:
                    {String(secondsLeft % 60).padStart(2, '0')}
                  </div>
                  <p className="patient-list-item__meta">
                    Hoàn tất xác nhận trước khi hết thời gian giữ chỗ.
                  </p>
                </div>
              )}

              <p className="booking-security-note">Yêu cầu gửi kèm Idempotency-Key an toàn</p>
            </aside>
          </div>
        </>
      )}

      <Modal
        open={confirmOpen}
        title="Xác nhận đặt lịch khám"
        onClose={() => setConfirmOpen(false)}
        footer={
          <>
            <Button
              variant="outline"
              disabled={convertMutation.isPending}
              onClick={() => setConfirmOpen(false)}
            >
              Kiểm tra lại
            </Button>
            <Button
              loading={convertMutation.isPending}
              disabled={convertMutation.isPending}
              onClick={handleConfirmBooking}
            >
              Hoàn tất đặt lịch
            </Button>
          </>
        }
      >
        <p>
          Xác nhận đặt lịch với <strong>{selectedDoctor?.fullName}</strong> vào{' '}
          <strong>
            {reservation?.date} ({reservation?.startTime} – {reservation?.endTime})
          </strong>
          ?
        </p>
      </Modal>
    </PatientShell>
  );
}
