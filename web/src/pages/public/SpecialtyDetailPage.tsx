import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import {
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { PublicLayout } from '@/pages/public/PublicLayout';

export function SpecialtyDetailPage() {
  const { specialtyId = '' } = useParams();

  const specialtyQuery = useQuery({
    queryKey: ['catalog', 'specialty', specialtyId],
    queryFn: () => catalogApi.getSpecialty(specialtyId),
    enabled: Boolean(specialtyId),
  });

  const servicesQuery = useQuery({
    queryKey: ['catalog', 'medical-services', specialtyId],
    queryFn: () => catalogApi.listMedicalServices({ specialtyId, page: 1, pageSize: 20 }),
    enabled: Boolean(specialtyId),
  });

  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', 'by-specialty', specialtyId],
    queryFn: () => catalogApi.listDoctors({ specialtyId, page: 1, pageSize: 20 }),
    enabled: Boolean(specialtyId),
  });

  const specialty = specialtyQuery.data?.data;
  usePageMeta(
    specialty?.name ?? 'Chi tiết chuyên khoa',
    specialty?.description ?? 'Thông tin chuyên khoa, dịch vụ khám và bác sĩ tại MediBook.',
  );

  const activeServices = (servicesQuery.data?.items ?? []).filter((m) => m.status === 'ACTIVE');
  const activeDoctors = (doctorsQuery.data?.items ?? []).filter((d) => d.status === 'ACTIVE');

  return (
    <PublicLayout>
      <Link to="/specialties" className="public-detail-breadcrumb">
        ← Quay lại danh sách chuyên khoa
      </Link>

      {specialtyQuery.isLoading && <Skeleton height="140px" />}

      {specialtyQuery.isError && (
        <ErrorState
          title="Không tìm thấy thông tin chuyên khoa"
          onRetry={() => void specialtyQuery.refetch()}
        />
      )}

      {specialty && (
        <>
          <header className="public-detail-header">
            <span className="public-card__code">{specialty.code}</span>
            <h1 className="public-section__title">{specialty.name}</h1>
            {specialty.description && <p className="public-card__meta">{specialty.description}</p>}
          </header>

          <section className="public-section" aria-labelledby="services-heading">
            <div className="public-section__head">
              <h2 id="services-heading" className="public-section__title">
                Dịch vụ khám
              </h2>
            </div>

            {servicesQuery.isLoading && <Skeleton height="100px" />}
            {servicesQuery.isSuccess && activeServices.length === 0 && (
              <EmptyState title="Chưa có dịch vụ khám cho chuyên khoa này" />
            )}
            {servicesQuery.isSuccess && activeServices.length > 0 && (
              <div className="public-grid">
                {activeServices.map((srv) => (
                  <article key={srv.id} className="public-card">
                    <span className="public-card__code">{srv.code}</span>
                    <h3 className="public-card__title">{srv.name}</h3>
                    {srv.description && <p className="public-card__desc">{srv.description}</p>}
                    <p className="public-card__meta">
                      Thời lượng: {srv.durationMinutes} phút
                      {srv.priceVnd !== undefined
                        ? ` · ${srv.priceVnd.toLocaleString('vi-VN')} đ`
                        : ''}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="public-section" aria-labelledby="specialty-doctors-heading">
            <div className="public-section__head">
              <h2 id="specialty-doctors-heading" className="public-section__title">
                Bác sĩ phụ trách
              </h2>
            </div>

            {doctorsQuery.isLoading && <Skeleton height="100px" />}
            {doctorsQuery.isSuccess && activeDoctors.length === 0 && (
              <EmptyState title="Chưa có bác sĩ trong chuyên khoa này" />
            )}
            {doctorsQuery.isSuccess && activeDoctors.length > 0 && (
              <div className="public-grid">
                {activeDoctors.map((doc) => (
                  <article key={doc.id} className="public-card">
                    <span className="public-card__code">{doc.title ?? 'Bác sĩ'}</span>
                    <h3 className="public-card__title">{doc.fullName}</h3>
                    <p className="public-card__desc">{doc.bio}</p>
                    <div className="public-card__actions">
                      <StatusBadge
                        label={doc.operationalStatus === 'AVAILABLE' ? 'Sẵn sàng' : 'Đang khám'}
                        tone={doc.operationalStatus === 'AVAILABLE' ? 'success' : 'warning'}
                      />
                      <Link to={`/doctors/${doc.id}`} className="public-section__link">
                        Xem lịch làm việc →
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
