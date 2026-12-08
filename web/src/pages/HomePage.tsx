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
  const branchNameOf = (branchId?: string) =>
    activeBranches.find((branch) => branch.id === branchId)?.name;

  return (
    <PublicLayout>
      <section className="public-hero" aria-labelledby="hero-title">
        <div className="public-hero__content">
          <div className="public-hero__badge-row">
            <h2 className="public-hero__brand-heading">MediBook</h2>
            <span className="public-hero__hospital">
              {mainHospital?.name ?? 'Hệ thống Phòng khám Đa khoa'}
            </span>
          </div>

          <h1 id="hero-title" className="public-hero__title">
            Đặt lịch khám dễ dàng
          </h1>
          <p className="public-hero__subtitle">
            Tìm bệnh viện, chuyên khoa và bác sĩ phù hợp với nhu cầu của bạn. Theo dõi hàng đợi
            trực tuyến, giảm thiểu chờ đợi.
          </p>

          <form className="public-hero__search" onSubmit={handleSearch} role="search">
            <div className="public-hero__search-input">
              <Input
                aria-label="Tìm bác sĩ hoặc chuyên khoa"
                placeholder="Tìm chuyên khoa, bác sĩ hoặc dịch vụ..."
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            <Button type="submit">Tìm kiếm</Button>
          </form>

          {activeSpecialties.length > 0 && (
            <div className="public-hero__tags">
              <span>Gợi ý tìm kiếm:</span>
              {activeSpecialties.slice(0, 4).map((spec) => (
                <Link
                  key={spec.id}
                  to={`/specialties/${spec.id}`}
                  className="public-hero__tag"
                >
                  #{spec.name}
                </Link>
              ))}
            </div>
          )}
        </div>

        <aside className="public-hero__quick-wrap" aria-label="Đặt lịch nhanh">
          <div className="public-hero__quick-card">
            <h3 className="public-hero__quick-title">ĐẶT LỊCH</h3>
            <p className="public-card__meta">Chọn lịch phù hợp với chuyên gia y tế</p>
            <ul className="public-hero__quick-list">
              <li className="public-hero__quick-item">✓ Chủ động thời gian, đặt hẹn 24/7</li>
              <li className="public-hero__quick-item">✓ Theo dõi số thứ tự theo thời gian thực</li>
            </ul>
            <Link to="/patient/book">
              <Button>Đặt lịch trực tuyến ngay</Button>
            </Link>
          </div>
          <p className="public-hero__hotline">
            Hỗ trợ tư vấn: <a href="tel:19006868">1900 6868</a>
          </p>
        </aside>
      </section>

      <section className="public-section" aria-labelledby="specialties-heading">
        <div className="public-section__head">
          <div>
            <h2 id="specialties-heading" className="public-section__title">
              Khám theo chuyên khoa
            </h2>
            <p className="public-section__sub">
              Đầy đủ các chuyên khoa trọng điểm với đội ngũ bác sĩ giàu kinh nghiệm
            </p>
          </div>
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
          <div className="public-grid--4">
            {activeSpecialties.map((item) => (
              <article key={item.id} className="public-card">
                <div className="public-card__body">
                  <div className="public-card__head">
                    <span className="public-card__initial" aria-hidden="true">
                      {item.name.charAt(0).toUpperCase()}
                    </span>
                    <div className="public-card__heading-text">
                      <h3 className="public-card__title">{item.name}</h3>
                      <p className="public-card__desc">{item.description}</p>
                    </div>
                  </div>
                </div>
                <div className="public-card__actions">
                  <Link to={`/specialties/${item.id}`} className="public-section__link">
                    Chi tiết chuyên khoa →
                  </Link>
                  <span className="public-card__code">{item.code}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="public-section" aria-labelledby="doctors-heading">
        <div className="public-section__head">
          <div>
            <h2 id="doctors-heading" className="public-section__title">
              Bác sĩ nổi bật
            </h2>
            <p className="public-section__sub">
              Đội ngũ chuyên gia sẵn sàng tư vấn và thăm khám trực tiếp
            </p>
          </div>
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
          <div className="public-grid--3">
            {activeDoctors.map((doc) => (
              <article key={doc.id} className="public-card">
                <div className="public-card__body">
                  <div className="public-card__head">
                    <span className="public-card__avatar" aria-hidden="true">
                      BS
                    </span>
                    <div className="public-card__heading-text">
                      <h3 className="public-card__title">{doc.fullName}</h3>
                      <p className="public-card__code">{doc.title ?? 'Bác sĩ'}</p>
                      <StatusBadge
                        label={doc.operationalStatus === 'AVAILABLE' ? 'Sẵn sàng' : 'Đang khám'}
                        tone={doc.operationalStatus === 'AVAILABLE' ? 'success' : 'warning'}
                      />
                    </div>
                  </div>
                  <p className="public-card__desc">
                    {doc.bio ?? 'Khám và tư vấn chuyên khoa.'}
                  </p>
                  <p className="public-card__meta">
                    {[
                      doc.experienceYears ? `${doc.experienceYears} năm kinh nghiệm` : null,
                      branchNameOf(doc.branchIds?.[0]),
                    ]
                      .filter(Boolean)
                      .join(' • ') || 'Lịch khám cập nhật trực tuyến'}
                  </p>
                </div>
                <div className="public-card__actions">
                  <Link to={`/doctors/${doc.id}`} className="public-section__link">
                    Xem lịch khám →
                  </Link>
                  <Link to={`/patient/book?doctorId=${encodeURIComponent(doc.id)}`}>
                    <Button size="sm" variant="outline">
                      Đặt khám
                    </Button>
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="public-network-grid" aria-labelledby="branches-heading">
        <div className="public-steps-card">
          <h2 className="public-section__title">Quy trình đặt khám 3 bước tinh gọn</h2>
          <p className="public-section__sub">
            Trải nghiệm thăm khám hiện đại, không xếp hàng chờ đợi
          </p>
          <div className="public-steps-grid">
            <div>
              <span className="public-step-num">1</span>
              <h3 className="public-card__title">Tìm bác sĩ & chuyên khoa</h3>
              <p className="public-card__meta">
                Lựa chọn bác sĩ theo chuyên môn hoặc cơ sở gần nhất.
              </p>
            </div>
            <div>
              <span className="public-step-num">2</span>
              <h3 className="public-card__title">Chọn khung giờ tiện lợi</h3>
              <p className="public-card__meta">
                Lịch khám cập nhật theo thời gian thực và giữ chỗ an toàn.
              </p>
            </div>
            <div>
              <span className="public-step-num">3</span>
              <h3 className="public-card__title">Nhận số thứ tự khám</h3>
              <p className="public-card__meta">
                Theo dõi số thứ tự trực tuyến và vào thẳng phòng khám.
              </p>
            </div>
          </div>
        </div>

        <aside className="public-branches-dark" aria-labelledby="branches-heading">
          <span className="public-branches-dark__eyebrow">Mạng lưới cơ sở</span>
          <h2 id="branches-heading" className="public-branches-dark__title">
            Cơ sở & Liên hệ
          </h2>
          {branchesQuery.isLoading && <Skeleton height="80px" />}
          {branchesQuery.isError && (
            <ErrorState
              title="Không thể tải danh sách cơ sở"
              onRetry={() => void branchesQuery.refetch()}
            />
          )}
          {branchesQuery.isSuccess && activeBranches.length > 0 && (
            <ul className="public-branches-dark__list">
              {activeBranches.map((branch) => (
                <li key={branch.id} className="public-branches-dark__item">
                  <strong className="public-branches-dark__name">{branch.name}</strong>
                  <span className="public-branches-dark__address">{branch.address}</span>
                  {branch.phone && (
                    <a className="public-branches-dark__phone" href={`tel:${branch.phone}`}>
                      Hotline: {branch.phone}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </section>
    </PublicLayout>
  );
}
