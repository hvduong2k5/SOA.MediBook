import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
  StatusBadge,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { PublicLayout } from '@/pages/public/PublicLayout';

export function HomePage() {
  usePageMeta(
    'Trang chủ',
    'Tra cứu chuyên khoa, bác sĩ, cơ sở phòng khám và lịch làm việc tại MediBook.',
  );

  const navigate = useNavigate();
  const [keyword, setKeyword] = useState('');

  const hospitalsQuery = useQuery({
    queryKey: ['catalog', 'hospitals'],
    queryFn: () => catalogApi.listHospitals({ page: 1, pageSize: 10 }),
  });

  const branchesQuery = useQuery({
    queryKey: ['catalog', 'branches'],
    queryFn: () => catalogApi.listBranches({ page: 1, pageSize: 10 }),
  });

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'home'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 8 }),
  });

  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', 'home'],
    queryFn: () => catalogApi.listDoctors({ page: 1, pageSize: 6 }),
  });

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = keyword.trim();
    navigate(q ? `/doctors?keyword=${encodeURIComponent(q)}` : '/doctors');
  };

  const activeDoctors = (doctorsQuery.data?.items ?? []).filter((d) => d.status === 'ACTIVE');
  const activeSpecialties = (specialtiesQuery.data?.items ?? []).filter(
    (s) => s.status === 'ACTIVE',
  );
  const activeBranches = (branchesQuery.data?.items ?? []).filter((b) => b.status === 'ACTIVE');
  const mainHospital = hospitalsQuery.data?.items?.[0];

  return (
    <PublicLayout>
      <section className="public-hero" aria-labelledby="hero-title">
        <p className="public-hero__eyebrow">
          {mainHospital?.name ?? 'Hệ thống Phòng khám Đa khoa'}
        </p>
        <h1 id="hero-title" className="public-hero__title">
          MediBook
        </h1>
        <p className="public-hero__subtitle">
          Tìm kiếm chuyên khoa, bác sĩ phù hợp và xem lịch khám trực tiếp trước khi đặt hẹn.
        </p>
        <form className="public-hero__search" onSubmit={handleSearch} role="search">
          <div className="public-hero__search-input">
            <Input
              aria-label="Tìm bác sĩ hoặc chuyên khoa"
              placeholder="Nhập tên bác sĩ hoặc chuyên khoa..."
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
          <Button type="submit">Tìm bác sĩ</Button>
        </form>
      </section>

      <section className="public-section" aria-labelledby="specialties-heading">
        <div className="public-section__head">
          <h2 id="specialties-heading" className="public-section__title">
            Chuyên khoa
          </h2>
          <Link to="/specialties" className="public-section__link">
            Xem tất cả chuyên khoa →
          </Link>
        </div>

        {specialtiesQuery.isLoading && <Skeleton height="120px" />}
        {specialtiesQuery.isError && (
          <ErrorState
            title="Không thể tải danh sách chuyên khoa"
            onRetry={() => void specialtiesQuery.refetch()}
          />
        )}
        {specialtiesQuery.isSuccess && activeSpecialties.length === 0 && (
          <EmptyState title="Chưa có chuyên khoa nào" />
        )}
        {specialtiesQuery.isSuccess && activeSpecialties.length > 0 && (
          <div className="public-grid">
            {activeSpecialties.map((item) => (
              <article key={item.id} className="public-card">
                <span className="public-card__code">{item.code}</span>
                <h3 className="public-card__title">{item.name}</h3>
                <p className="public-card__desc">{item.description}</p>
                <div className="public-card__actions">
                  <Link
                    to={`/specialties/${item.id}`}
                    className="public-section__link"
                  >
                    Chi tiết chuyên khoa →
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="public-section" aria-labelledby="doctors-heading">
        <div className="public-section__head">
          <h2 id="doctors-heading" className="public-section__title">
            Đội ngũ bác sĩ nổi bật
          </h2>
          <Link to="/doctors" className="public-section__link">
            Xem tất cả bác sĩ →
          </Link>
        </div>

        {doctorsQuery.isLoading && <Skeleton height="120px" />}
        {doctorsQuery.isError && (
          <ErrorState
            title="Không thể tải danh sách bác sĩ"
            onRetry={() => void doctorsQuery.refetch()}
          />
        )}
        {doctorsQuery.isSuccess && activeDoctors.length === 0 && (
          <EmptyState title="Chưa có bác sĩ khả dụng" />
        )}
        {doctorsQuery.isSuccess && activeDoctors.length > 0 && (
          <div className="public-grid">
            {activeDoctors.map((doc) => (
              <article key={doc.id} className="public-card">
                <span className="public-card__code">{doc.title ?? 'Bác sĩ'}</span>
                <h3 className="public-card__title">{doc.fullName}</h3>
                <p className="public-card__desc">
                  {doc.bio ?? 'Khám và tư vấn chuyên khoa.'}
                </p>
                <div className="public-card__actions">
                  <StatusBadge
                    label={doc.operationalStatus === 'AVAILABLE' ? 'Sẵn sàng' : 'Đang khám'}
                    tone={doc.operationalStatus === 'AVAILABLE' ? 'success' : 'warning'}
                  />
                  <Link to={`/doctors/${doc.id}`} className="public-section__link">
                    Xem lịch khám →
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="public-section" aria-labelledby="branches-heading">
        <div className="public-section__head">
          <h2 id="branches-heading" className="public-section__title">
            Cơ sở & Liên hệ
          </h2>
        </div>

        {branchesQuery.isLoading && <Skeleton height="100px" />}
        {branchesQuery.isError && (
          <ErrorState
            title="Không thể tải danh sách cơ sở"
            onRetry={() => void branchesQuery.refetch()}
          />
        )}
        {branchesQuery.isSuccess && activeBranches.length > 0 && (
          <div className="public-branches-grid">
            {activeBranches.map((branch) => (
              <article key={branch.id} className="public-card">
                <span className="public-card__code">{branch.code}</span>
                <h3 className="public-card__title">{branch.name}</h3>
                <p className="public-card__meta">Địa chỉ: {branch.address}</p>
                {branch.phone && <p className="public-card__meta">Hotline: {branch.phone}</p>}
                <div className="public-card__actions">
                  <Link
                    to={`/doctors?branchId=${encodeURIComponent(branch.id)}`}
                    className="public-section__link"
                  >
                    Bác sĩ tại cơ sở →
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </PublicLayout>
  );
}
