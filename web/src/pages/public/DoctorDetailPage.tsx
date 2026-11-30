import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import {
  Button,
  DatePicker,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { PublicLayout } from '@/pages/public/PublicLayout';

type ScheduleViewMode = 'week' | 'day';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function DoctorDetailPage() {
  const { doctorId = '' } = useParams();
  const [viewMode, setViewMode] = useState<ScheduleViewMode>('week');
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);

  const doctorQuery = useQuery({
    queryKey: ['catalog', 'doctor', doctorId],
    queryFn: () => catalogApi.getDoctor(doctorId),
    enabled: Boolean(doctorId),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'all'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 50 }),
  });

  const branchesQuery = useQuery({
    queryKey: ['catalog', 'branches', 'all'],
    queryFn: () => catalogApi.listBranches({ page: 1, pageSize: 50 }),
  });

  const fromDate = selectedDate;
  const toDate = viewMode === 'day' ? selectedDate : addDays(selectedDate, 6);

  const availabilityQuery = useQuery({
    queryKey: ['catalog', 'availability', doctorId, fromDate, toDate],
    queryFn: () =>
      catalogApi.getProviderAvailability({
        doctorId,
        fromDate,
        toDate,
      }),
    enabled: Boolean(doctorId),
  });

  const doctor = doctorQuery.data?.data;
  usePageMeta(
    doctor?.fullName ?? 'Chi tiết bác sĩ',
    doctor?.bio ?? 'Thông tin bác sĩ và lịch làm việc tại MediBook.',
  );

  const specialtyMap = new Map(
    (specialtiesQuery.data?.items ?? []).map((s) => [s.id, s.name]),
  );
  const branchMap = new Map(
    (branchesQuery.data?.items ?? []).map((b) => [b.id, b.name]),
  );
  const slots = availabilityQuery.data?.items ?? [];

  return (
    <PublicLayout>
      <Link to="/doctors" className="public-detail-breadcrumb">
        ← Quay lại danh sách bác sĩ
      </Link>

      {doctorQuery.isLoading && <Skeleton height="160px" />}

      {doctorQuery.isError && (
        <ErrorState
          title="Không tìm thấy thông tin bác sĩ"
          onRetry={() => void doctorQuery.refetch()}
        />
      )}

      {doctor && doctor.status === 'ACTIVE' && (
        <>
          <header className="public-detail-header">
            <span className="public-card__code">{doctor.title ?? 'Bác sĩ'}</span>
            <h1 className="public-section__title">{doctor.fullName}</h1>
            {doctor.bio && <p className="public-card__meta">{doctor.bio}</p>}
            {doctor.experienceYears !== undefined && (
              <p className="public-card__meta">
                Kinh nghiệm: {doctor.experienceYears} năm
              </p>
            )}
            <div className="public-detail-badges">
              <StatusBadge
                label={doctor.operationalStatus === 'AVAILABLE' ? 'Sẵn sàng' : 'Đang khám'}
                tone={doctor.operationalStatus === 'AVAILABLE' ? 'success' : 'warning'}
              />
              {doctor.specialtyIds.map((id) => (
                <StatusBadge
                  key={id}
                  label={specialtyMap.get(id) ?? 'Chuyên khoa'}
                  tone="info"
                />
              ))}
              {doctor.branchIds.map((id) => (
                <StatusBadge
                  key={id}
                  label={branchMap.get(id) ?? 'Cơ sở'}
                  tone="neutral"
                />
              ))}
            </div>
          </header>

          <section className="public-section" aria-labelledby="schedule-heading">
            <div className="public-schedule-toolbar">
              <h2 id="schedule-heading" className="public-section__title">
                Lịch làm việc ({viewMode === 'day' ? 'Theo ngày' : 'Theo tuần'})
              </h2>
              <div className="public-schedule-tabs">
                <DatePicker
                  aria-label="Chọn ngày xem lịch"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value || todayIso())}
                />
                <Button
                  size="sm"
                  variant={viewMode === 'day' ? 'primary' : 'outline'}
                  onClick={() => setViewMode('day')}
                >
                  Theo ngày
                </Button>
                <Button
                  size="sm"
                  variant={viewMode === 'week' ? 'primary' : 'outline'}
                  onClick={() => setViewMode('week')}
                >
                  Theo tuần
                </Button>
              </div>
            </div>

            {availabilityQuery.isLoading && <Skeleton height="120px" />}

            {availabilityQuery.isError && (
              <ErrorState
                title="Không thể tải lịch làm việc"
                onRetry={() => void availabilityQuery.refetch()}
              />
            )}

            {availabilityQuery.isSuccess && slots.length === 0 && (
              <EmptyState
                title="Chưa có lịch khám trong khoảng thời gian này"
                description="Thử chuyển sang chế độ Theo tuần hoặc chọn ngày khác."
              />
            )}

            {availabilityQuery.isSuccess && slots.length > 0 && (
              <div className="public-slot-list">
                {slots.map((slot) => (
                  <article key={slot.id} className="public-slot-card">
                    <span className="public-slot-card__time">
                      {slot.date} · {slot.startTime} – {slot.endTime}
                    </span>
                    <span className="public-slot-card__meta">
                      {branchMap.get(slot.branchId) ?? 'Cơ sở'}
                    </span>
                    {slot.roomName && (
                      <span className="public-slot-card__meta">{slot.roomName}</span>
                    )}
                    <div className="public-card__actions">
                      <StatusBadge
                        label={
                          slot.status === 'OPEN'
                            ? `Còn ${slot.availableSlots}/${slot.totalSlots} chỗ`
                            : 'Đã đầy'
                        }
                        tone={slot.status === 'OPEN' ? 'success' : 'neutral'}
                      />
                      <Link
                        to={`/patient/book?doctorId=${encodeURIComponent(doctor.id)}&date=${encodeURIComponent(slot.date)}`}
                        className="public-section__link"
                      >
                        Đặt lịch →
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </PublicLayout>
  );
}
