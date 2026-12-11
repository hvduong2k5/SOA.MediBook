import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { catalogApi } from '@/api/endpoints/catalog';
import type { DoctorSchedule, SlotAvailabilityItem } from '@/api/types';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
  StatusBadge,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { ictToday, ictDayStartUtc, ictDayEndUtc } from '@/lib/clinicTime';
import { PublicLayout } from '@/pages/public/PublicLayout';

const CLINIC_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const TITLE_TOKENS = new Set([
  'BS.',
  'BS',
  'ThS.',
  'ThS',
  'TS.',
  'TS',
  'GS.',
  'GS',
  'PGS.',
  'PGS',
  'CKI',
  'CKII',
  'BSCKI',
  'BSCKII',
]);

const WEEKDAY_LABELS = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

function todayIso(): string {
  return ictToday();
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function diffDays(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00Z`).getTime();
  const to = new Date(`${toIso}T00:00:00Z`).getTime();
  return Math.round((to - from) / 86_400_000);
}

function formatDate(isoDate: string): string {
  const [year = '', month = '', day = ''] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

function weekdayLabel(isoDate: string): string {
  return WEEKDAY_LABELS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()] ?? 'Ngày';
}

function formatClock(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: CLINIC_TIME_ZONE,
  }).format(new Date(iso));
}

/** Ngày theo múi giờ phòng khám, dạng YYYY-MM-DD. */
function ictDateOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: CLINIC_TIME_ZONE,
  }).format(new Date(iso));
}

function initialsOf(fullName: string): string {
  const words = fullName
    .trim()
    .split(/\s+/)
    .filter((word) => word && !TITLE_TOKENS.has(word));

  if (words.length === 0) return 'BS';
  if (words.length === 1) {
    const only = words[0] ?? '';
    return only.slice(0, 2).toUpperCase() || 'BS';
  }

  const last = words[words.length - 1] ?? '';
  const before = words[words.length - 2] ?? last;
  return `${before.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

function sortByStartTime<T extends { startTime: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.startTime.localeCompare(b.startTime));
}

function rangesOfDay(schedules: DoctorSchedule[], day: string): Array<{ key: string; text: string }> {
  return schedules
    .filter((schedule) => ictDateOf(schedule.startsAt) === day)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((schedule) => ({
      key: schedule.scheduleId,
      text: `${formatClock(schedule.startsAt)} – ${formatClock(schedule.endsAt)}`,
    }));
}

export function DoctorDetailPage() {
  const { doctorId = '' } = useParams();

  const [rangeStart, setRangeStart] = useState(todayIso);
  const [rangeEnd, setRangeEnd] = useState(() => addDays(todayIso(), 6));
  const [branchFilter, setBranchFilter] = useState('');
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [selectedSlotId, setSelectedSlotId] = useState('');

  const doctorQuery = useQuery({
    queryKey: ['catalog', 'doctor', doctorId],
    queryFn: () => catalogApi.getDoctor(doctorId),
    enabled: Boolean(doctorId),
  });

  const doctorSpecialtiesQuery = useQuery({
    queryKey: ['catalog', 'doctor-specialties', doctorId],
    queryFn: () => catalogApi.listDoctorSpecialties(doctorId),
    enabled: Boolean(doctorId),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'all'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 50 }),
  });

  const branchesQuery = useQuery({
    queryKey: ['catalog', 'branches', 'all-pages'],
    queryFn: () => catalogApi.listAllBranches(),
  });

  const schedulesQuery = useQuery({
    queryKey: ['catalog', 'doctor-schedules', doctorId, rangeStart, rangeEnd],
    queryFn: () =>
      catalogApi.listDoctorSchedules({
        doctorId,
        from: ictDayStartUtc(rangeStart),
        to: ictDayEndUtc(rangeEnd),
        status: 'PUBLISHED',
      }),
    enabled: Boolean(doctorId),
  });

  const slotsQuery = useQuery({
    queryKey: ['slots', 'availability', 'week', doctorId, rangeStart, rangeEnd],
    queryFn: () =>
      appointmentsApi.getSlotAvailability({
        doctorId,
        fromDate: rangeStart,
        toDate: rangeEnd,
      }),
    enabled: Boolean(doctorId),
  });

  const doctor = doctorQuery.data?.data;
  usePageMeta(
    doctor?.fullName ?? 'Hồ sơ bác sĩ',
    doctor?.bio ?? 'Thông tin công khai và lịch khám của bác sĩ tại MediBook.',
  );

  const specialtyNameById = useMemo(
    () => new Map((specialtiesQuery.data?.items ?? []).map((item) => [item.id, item.name])),
    [specialtiesQuery.data],
  );
  const branchNameById = useMemo(
    () => new Map((branchesQuery.data ?? []).map((item) => [item.id, item.name])),
    [branchesQuery.data],
  );

  const publishedSchedules = schedulesQuery.data?.items ?? [];
  const slotItems = slotsQuery.data?.items;
  const activeBranches = useMemo(() => {
    const availableBranchIds = new Set([
      ...(schedulesQuery.data?.items ?? []).map((schedule) => schedule.branchId),
      ...(slotItems ?? []).map((slot) => slot.branchId),
    ]);
    return (branchesQuery.data ?? []).filter(
      (branch) => branch.status === 'ACTIVE' && availableBranchIds.has(branch.id),
    );
  }, [branchesQuery.data, schedulesQuery.data, slotItems]);
  const branchOptions = activeBranches.map(
    (branch) => ({
      value: branch.id,
      label: branch.name,
    }),
  );

  const doctorSpecialties = doctorSpecialtiesQuery.data?.items ?? [];
  const primarySpecialty = doctorSpecialties.find((item) => item.isPrimary) ?? doctorSpecialties[0];
  const primarySpecialtyName = primarySpecialty
    ? specialtyNameById.get(primarySpecialty.specialtyId)
    : undefined;
  const schedules = publishedSchedules.filter((schedule) => !branchFilter || schedule.branchId === branchFilter);
  const scheduledBranches = [...new Set(publishedSchedules.map((schedule) => schedule.branchId))]
    .map((id) => branchNameById.get(id))
    .filter(Boolean);
  const slots = (slotItems ?? []).filter((slot) => !branchFilter || slot.branchId === branchFilter);

  useEffect(() => {
    if (branchFilter && schedulesQuery.isSuccess && slotsQuery.isSuccess && branchesQuery.isSuccess &&
        !activeBranches.some((branch) => branch.id === branchFilter)) {
      setBranchFilter('');
      setSelectedSlotId('');
    }
  }, [branchFilter, schedulesQuery.isSuccess, slotsQuery.isSuccess, branchesQuery.isSuccess, activeBranches]);

  const displayDays = useMemo(() => {
    const span = Math.min(Math.max(diffDays(rangeStart, rangeEnd), 0), 6);
    return Array.from({ length: span + 1 }, (_, index) => addDays(rangeStart, index));
  }, [rangeStart, rangeEnd]);

  const workingDayCount = displayDays.filter((day) =>
    schedules.some((schedule) => ictDateOf(schedule.startsAt) === day),
  ).length;

  useEffect(() => {
    if (selectedDate < rangeStart || selectedDate > rangeEnd) {
      setSelectedDate(rangeStart);
    }
  }, [rangeStart, rangeEnd, selectedDate]);

  useEffect(() => {
    if (!selectedSlotId) return;
    const stillAvailable = (slotItems ?? []).some(
      (slot) => slot.slotId === selectedSlotId && slot.date === selectedDate &&
        (!branchFilter || slot.branchId === branchFilter) && slot.status === 'AVAILABLE' && slot.remaining > 0,
    );
    if (!stillAvailable) setSelectedSlotId('');
  }, [selectedSlotId, slotItems, selectedDate, branchFilter]);

  const daySlots = sortByStartTime(slots.filter((slot) => slot.date === selectedDate));
  const selectedSlot = slotsQuery.isSuccess
    ? daySlots.find((slot) => slot.slotId === selectedSlotId && slot.status === 'AVAILABLE' && slot.remaining > 0)
    : undefined;

  const handleStartChange = (value: string) => {
    if (!value) return;
    const span = Math.max(diffDays(rangeStart, rangeEnd), 0);
    setRangeStart(value);
    setRangeEnd(addDays(value, span));
  };

  const handleEndChange = (value: string) => {
    if (!value) return;
    setRangeEnd(value < rangeStart ? rangeStart : value);
  };

  const scrollToSlots = () => {
    const target = document.getElementById('doctor-slot-grid');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target?.focus?.();
  };

  const badgeForDay = (day: string): { label: string; tone: 'success' | 'warning' | 'neutral' } => {
    const hasSchedule = schedules.some(
      (schedule) => ictDateOf(schedule.startsAt) === day,
    );
    if (!hasSchedule) return { label: 'Không có lịch', tone: 'neutral' };
    // Lịch PUBLISHED chưa đủ để khẳng định còn chỗ: phải có slot thật từ Scheduling.
    if (!slotsQuery.isSuccess) return { label: 'Chưa xác định', tone: 'neutral' };
    const hasOpenSlot = slots.some(
      (slot) => slot.date === day && slot.remaining > 0 && slot.status === 'AVAILABLE',
    );
    return hasOpenSlot
      ? { label: 'Còn slot', tone: 'success' }
      : { label: 'Hết slot', tone: 'warning' };
  };

  return (
    <PublicLayout>
      <nav className="public-breadcrumb" aria-label="Đường dẫn">
        <Link to="/">Trang chủ</Link>
        <span aria-hidden="true">›</span>
        <Link to="/doctors">Bác sĩ</Link>
        <span aria-hidden="true">›</span>
        <span aria-current="page">Hồ sơ bác sĩ</span>
      </nav>

      <section className="public-page-hero" aria-labelledby="doctor-detail-title">
        <div className="public-page-hero__content">
          <span className="public-page-hero__badge">Hồ sơ công khai</span>
          <h1 id="doctor-detail-title" className="public-page-hero__title">
            Hồ sơ bác sĩ
          </h1>
          <p className="public-page-hero__subtitle">
            Thông tin công khai và lịch khám đã được công bố.
          </p>
        </div>
      </section>

      {doctorQuery.isLoading && <Skeleton height="160px" />}

      {doctorQuery.isError && (
        <ErrorState
          title="Không tìm thấy thông tin bác sĩ"
          onRetry={() => void doctorQuery.refetch()}
        />
      )}

      {doctor && doctor.status !== 'ACTIVE' && (
        <EmptyState
          title="Bác sĩ hiện không hoạt động"
          description="Vui lòng chọn bác sĩ khác trong danh sách công khai."
        />
      )}

      {doctor && doctor.status === 'ACTIVE' && (
        <div className="doctor-detail-layout">
          <div className="doctor-detail-main">
            <section className="doctor-profile-card" aria-labelledby="doctor-name">
              <div className="doctor-profile-card__head">
                <span className="doctor-profile-card__avatar" aria-hidden="true">
                  {initialsOf(doctor.fullName)}
                </span>
                <div className="doctor-profile-card__badges">
                  <StatusBadge label="Đang hoạt động" tone="success" />
                </div>
              </div>

              <h2 id="doctor-name" className="doctor-profile-card__name">
                {doctor.fullName}
              </h2>

              <p className="doctor-profile-card__headline">
                {[doctor.title, primarySpecialtyName].filter(Boolean).join(' • ')}
              </p>

              <div className="doctor-profile-card__chips">
                {doctorSpecialties.map((item) => (
                  <span
                    key={item.specialtyId}
                    className={`doctor-chip ${item.isPrimary ? 'doctor-chip--primary' : ''}`.trim()}
                  >
                    {specialtyNameById.get(item.specialtyId) ?? 'Chuyên khoa'}
                    {item.isPrimary ? ' (Chính)' : ''}
                  </span>
                ))}
              </div>

              {doctor.bio && <p className="doctor-profile-card__bio">{doctor.bio}</p>}

              <p className="doctor-profile-card__branch">
                <span>Cơ sở theo lịch công bố:</span>{' '}
                <strong>{scheduledBranches.join(', ') || 'Chưa có lịch công bố'}</strong>
              </p>
            </section>

            <section className="doctor-schedule-card" aria-labelledby="doctor-schedule-title">
              <h2 id="doctor-schedule-title" className="doctor-card__title">
                Lịch làm việc đã công bố
              </h2>

              <div className="doctor-schedule-filters">
                <label className="doctor-schedule-field">
                  <span className="doctor-schedule-field__label">Từ ngày</span>
                  <Input
                    type="date"
                    aria-label="Từ ngày"
                    value={rangeStart}
                    onChange={(event) => handleStartChange(event.target.value)}
                  />
                </label>
                <label className="doctor-schedule-field">
                  <span className="doctor-schedule-field__label">Đến ngày</span>
                  <Input
                    type="date"
                    aria-label="Đến ngày"
                    value={rangeEnd}
                    onChange={(event) => handleEndChange(event.target.value)}
                  />
                </label>
                <label className="doctor-schedule-field">
                  <span className="doctor-schedule-field__label">Cơ sở</span>
                  <Select
                    aria-label="Cơ sở"
                    value={branchFilter}
                    onChange={(event) => setBranchFilter(event.target.value)}
                    placeholder="Cơ sở có lịch trong khoảng ngày"
                    options={branchOptions}
                  />
                </label>
              </div>

              {schedulesQuery.isLoading && <Skeleton height="120px" />}

              {schedulesQuery.isError && (
                <ErrorState
                  title="Không thể tải lịch làm việc"
                  onRetry={() => void schedulesQuery.refetch()}
                />
              )}

              {schedulesQuery.isSuccess && (
                <>
                  <div className="doctor-week-strip__head">
                    <span className="doctor-week-strip__eyebrow">TUẦN LÀM VIỆC HIỆN TẠI</span>
                    <span className="doctor-week-strip__count">{workingDayCount} ngày làm việc</span>
                  </div>

                  <div className="doctor-week-strip">
                    {displayDays.map((day) => {
                      const ranges = rangesOfDay(schedules, day);
                      const badge = badgeForDay(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          className="doctor-week-day"
                          aria-pressed={selectedDate === day}
                          aria-label={`${weekdayLabel(day)} ${formatDate(day)}`}
                          onClick={() => {
                            setSelectedDate(day);
                            setSelectedSlotId('');
                          }}
                        >
                          <span className="doctor-week-day__label">{weekdayLabel(day)}</span>
                          <span className="doctor-week-day__date">{formatDate(day)}</span>
                          {ranges.length > 0 ? (
                            ranges.map((range) => (
                              <span key={range.key} className="doctor-week-day__range">
                                {range.text}
                              </span>
                            ))
                          ) : (
                            <span className="doctor-week-day__range">—</span>
                          )}
                          <span
                            className={`doctor-week-day__badge doctor-week-day__badge--${badge.tone}`}
                          >
                            {badge.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {schedules.length === 0 && (
                    <EmptyState
                      title="Chưa có lịch khám trong khoảng thời gian này"
                      description="Thử mở rộng khoảng ngày hoặc chọn cơ sở khác."
                    />
                  )}

                  <p className="doctor-schedule-note">
                    Lịch làm việc trạng thái PUBLISHED là khung giờ bác sĩ trực tiếp tại phòng khám.
                    Số lượng lượt khám mỗi ngày có giới hạn. Vui lòng chọn khung giờ còn chỗ ở cột
                    phải để đặt hẹn.
                  </p>
                </>
              )}
            </section>
          </div>

          <aside className="doctor-detail-side">
            <section className="doctor-quick-book" aria-labelledby="doctor-quick-book-title">
              <h2 id="doctor-quick-book-title" className="doctor-card__title">
                Đặt lịch khám nhanh
              </h2>
              <p className="doctor-quick-book__desc">
                Chọn cơ sở và kiểm tra lịch khám khả dụng của bác sĩ.
              </p>
              <span className="doctor-quick-book__label">CƠ SỞ KHÁM</span>
              <Select
                aria-label="Cơ sở khám nhanh"
                value={branchFilter}
                onChange={(event) => setBranchFilter(event.target.value)}
                placeholder="Cơ sở có lịch trong khoảng ngày"
                options={branchOptions}
              />
              <p className="doctor-quick-book__hint">
                Chọn ngày và khung giờ ở cột giữa để xem giờ còn trống.
              </p>
              <Button type="button" className="doctor-quick-book__submit" onClick={scrollToSlots}>
                Chọn lịch khám
              </Button>
              <p className="doctor-quick-book__note">Xác nhận lịch tức thì qua SMS / Email y tế</p>
            </section>

            <section
              className="doctor-slot-card"
              id="doctor-slot-grid"
              tabIndex={-1}
              aria-labelledby="doctor-slot-title"
            >
              <div className="doctor-slot-card__head">
                <h2 id="doctor-slot-title" className="doctor-card__title">
                  Khung giờ còn chỗ
                </h2>
              </div>
              <p className="doctor-slot-card__selected">Ngày đang chọn: {formatDate(selectedDate)}</p>

              {slotsQuery.isLoading && <Skeleton height="160px" />}

              {slotsQuery.isError && (
                <ErrorState
                  title="Không thể tải khung giờ"
                  onRetry={() => void slotsQuery.refetch()}
                />
              )}

              {slotsQuery.isSuccess && daySlots.length === 0 && (
                <EmptyState title="Chưa có khung giờ trống trong khoảng thời gian này" />
              )}

              {slotsQuery.isSuccess && daySlots.length > 0 && (
                <div className="doctor-slot-grid" role="radiogroup" aria-label="Khung giờ còn chỗ">
                  {daySlots.map((slot: SlotAvailabilityItem) => {
                    const isAvailable = slot.status === 'AVAILABLE' && slot.remaining > 0;
                    return (
                      <button
                        key={slot.slotId}
                        type="button"
                        role="radio"
                        aria-checked={selectedSlotId === slot.slotId}
                        disabled={!isAvailable}
                        className="doctor-slot"
                        onClick={() => setSelectedSlotId(slot.slotId)}
                      >
                        <span className="doctor-slot__time">
                          {slot.startTime} – {slot.endTime}
                        </span>
                        <span className="doctor-slot__meta">
                          {isAvailable ? `Còn ${slot.remaining} chỗ` : 'Đã kín'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="doctor-slot-confirm">
                {selectedSlot ? (
                  <>
                    <div className="doctor-slot-confirm__info">
                      <span className="doctor-slot-confirm__label">Xác nhận khung giờ chọn:</span>
                      <strong className="doctor-slot-confirm__time">
                        {selectedSlot.startTime} – {selectedSlot.endTime}
                      </strong>
                      <span className="doctor-slot-confirm__branch">
                        · {branchNameById.get(selectedSlot.branchId) ?? 'Cơ sở đang cập nhật'}
                      </span>
                    </div>
                    <div className="doctor-slot-confirm__actions">
                      <StatusBadge label="Miễn phí đặt chỗ" tone="success" />
                      <Link
                        to={`/patient/book?${new URLSearchParams({
                          doctorId: doctor.id,
                          date: selectedDate,
                          ...(selectedSlot.specialtyId ? { specialtyId: selectedSlot.specialtyId } : {}),
                        })}`}
                        className="doctor-slot-confirm__cta"
                      >
                        Tiếp tục đặt lịch →
                      </Link>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="doctor-slot-confirm__label">
                      Chọn một khung giờ ở trên để tiếp tục
                    </span>
                    <Button type="button" disabled className="doctor-slot-confirm__cta">
                      Tiếp tục đặt lịch
                    </Button>
                  </>
                )}
              </div>
            </section>
          </aside>
        </div>
      )}
    </PublicLayout>
  );
}
