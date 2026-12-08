import { useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import {
  Button,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Pagination,
  Select,
  Skeleton,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { PublicLayout } from '@/pages/public/PublicLayout';

const PAGE_SIZE = 6;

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

export function DoctorsPage() {
  usePageMeta(
    'Danh sách bác sĩ',
    'Tìm kiếm bác sĩ theo chuyên khoa, cơ sở và xem lịch làm việc tại MediBook.',
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const keyword = searchParams.get('keyword') ?? '';
  const specialtyId = searchParams.get('specialtyId') ?? '';
  const branchId = searchParams.get('branchId') ?? '';
  const requestedPage = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const searchRef = useRef<HTMLInputElement>(null);

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', 'filter'],
    queryFn: () => catalogApi.listSpecialties({ page: 1, pageSize: 50 }),
  });

  const branchesQuery = useQuery({
    queryKey: ['catalog', 'branches', 'filter'],
    queryFn: () => catalogApi.listBranches({ page: 1, pageSize: 50 }),
  });

  const doctorsQuery = useQuery({
    queryKey: ['catalog', 'doctors', { keyword, specialtyId, branchId }],
    queryFn: () =>
      catalogApi.listDoctors({
        page: 1,
        pageSize: 50,
        keyword: keyword.trim() || undefined,
        specialtyId: specialtyId || undefined,
        branchId: branchId || undefined,
      }),
  });

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    if (key !== 'page') next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const clearFilters = () => {
    setSearchParams(new URLSearchParams(), { replace: true });
    searchRef.current?.focus();
  };

  const specialties = (specialtiesQuery.data?.items ?? []).filter((s) => s.status === 'ACTIVE');
  const branches = (branchesQuery.data?.items ?? []).filter((b) => b.status === 'ACTIVE');
  const activeDoctors = (doctorsQuery.data?.items ?? []).filter((d) => d.status === 'ACTIVE');

  const specialtyNameMap = new Map(specialties.map((s) => [s.id, s.name]));
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  const totalPages = Math.max(1, Math.ceil(activeDoctors.length / PAGE_SIZE));
  const currentPage = Math.min(requestedPage, totalPages);
  const pageDoctors = activeDoctors.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <PublicLayout>
      <nav className="public-breadcrumb" aria-label="Đường dẫn">
        <Link to="/">Trang chủ</Link>
        <span aria-hidden="true">›</span>
        <span aria-current="page">Bác sĩ</span>
      </nav>

      <section className="public-page-hero" aria-labelledby="doctors-title">
        <div className="public-page-hero__content">
          <span className="public-page-hero__badge">Mạng lưới bác sĩ MediBook</span>
          <h1 id="doctors-title" className="public-page-hero__title">
            Đội ngũ bác sĩ
          </h1>
          <p className="public-page-hero__subtitle">
            Lọc theo chuyên khoa, cơ sở phòng khám hoặc tên bác sĩ để chọn đúng người đồng hành
            cùng bạn.
          </p>
        </div>
        <div className="public-page-hero__trust">
          <span className="public-page-hero__trust-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M12 3 5 6v6c0 4.5 3 7.7 7 9 4-1.3 7-4.5 7-9V6l-7-3Z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </span>
          <span>Bác sĩ được xác thực chứng chỉ hành nghề và đang công tác tại MediBook</span>
        </div>
      </section>

      <form className="public-filter-card" role="search" onSubmit={(e) => e.preventDefault()}>
        <div className="public-filter-card__row">
          <div className="public-search-field">
            <span className="public-search-field__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="11" cy="11" r="6.5" />
                <path d="m16 16 4 4" />
              </svg>
            </span>
            <FormField id="doctor-keyword" label="Tìm theo tên bác sĩ">
              <Input
                id="doctor-keyword"
                ref={searchRef}
                className="public-search-field__input"
                placeholder="Ví dụ: Nguyễn Minh An..."
                value={keyword}
                onChange={(e) => updateParam('keyword', e.target.value)}
              />
            </FormField>
          </div>

          <div className="public-filter-select">
            <FormField id="doctor-specialty" label="Chuyên khoa">
              <Select
                id="doctor-specialty"
                value={specialtyId}
                onChange={(e) => updateParam('specialtyId', e.target.value)}
                options={specialties.map((s) => ({ value: s.id, label: s.name }))}
                placeholder="Tất cả chuyên khoa"
              />
            </FormField>
          </div>

          <div className="public-filter-select">
            <FormField id="doctor-branch" label="Cơ sở">
              <Select
                id="doctor-branch"
                value={branchId}
                onChange={(e) => updateParam('branchId', e.target.value)}
                options={branches.map((b) => ({ value: b.id, label: b.name }))}
                placeholder="Tất cả cơ sở"
              />
            </FormField>
          </div>

          <Button
            type="button"
            variant="outline"
            className="public-filter-card__reset"
            onClick={clearFilters}
          >
            <span aria-hidden="true">↺</span> Xóa bộ lọc
          </Button>
        </div>

        <div className="public-results-row">
          <span className="public-results-row__count">
            <span aria-hidden="true">≡</span> Hiển thị {pageDoctors.length} bác sĩ phù hợp
          </span>
          <span className="public-status-pill">
            <i aria-hidden="true" />
            Trạng thái: <strong>Đang công tác (ACTIVE)</strong>
          </span>
        </div>
      </form>

      {doctorsQuery.isLoading && <Skeleton height="160px" />}

      {doctorsQuery.isError && (
        <ErrorState
          title="Không thể tải danh sách bác sĩ"
          onRetry={() => void doctorsQuery.refetch()}
        />
      )}

      {doctorsQuery.isSuccess && activeDoctors.length === 0 && (
        <EmptyState
          title="Không tìm thấy bác sĩ phù hợp"
          description="Thử thay đổi bộ lọc chuyên khoa, cơ sở hoặc từ khóa."
        />
      )}

      {doctorsQuery.isSuccess && pageDoctors.length > 0 && (
        <>
          <div className="doctor-grid">
            {pageDoctors.map((doc) => {
              const specLinks = doc.specialtyIds
                .map((id) => ({ id, name: specialtyNameMap.get(id) }))
                .filter((item): item is { id: string; name: string } => Boolean(item.name));
              const branchLabels = doc.branchIds
                .map((id) => branchNameMap.get(id))
                .filter(Boolean) as string[];
              const isAvailable = doc.operationalStatus === 'AVAILABLE';

              return (
                <article key={doc.id} className="doctor-card">
                  <div className="doctor-card__head">
                    <span className="doctor-card__avatar" aria-hidden="true">
                      {initialsOf(doc.fullName)}
                    </span>
                    <div className="doctor-card__heading-text">
                      <span
                        className={`doctor-card__status ${isAvailable ? '' : 'doctor-card__status--muted'}`.trim()}
                      >
                        <i aria-hidden="true" />
                        {isAvailable ? 'Đang công tác' : 'Đang tiếp bệnh nhân'}
                      </span>
                      <h2 className="doctor-card__name">{doc.fullName}</h2>
                      {doc.title && <p className="doctor-card__title">{doc.title}</p>}
                    </div>
                  </div>

                  {specLinks.length > 0 && (
                    <div className="doctor-card__tags">
                      {specLinks.map((item) => (
                        <Link
                          key={item.id}
                          to={`/doctors?specialtyId=${encodeURIComponent(item.id)}`}
                          className="doctor-card__tag"
                        >
                          {item.name}
                        </Link>
                      ))}
                    </div>
                  )}

                  <p className="doctor-card__bio">
                    {doc.bio ?? 'Bác sĩ đang cập nhật giới thiệu chuyên môn.'}
                  </p>

                  <p className="doctor-card__meta">
                    {[
                      doc.experienceYears ? `${doc.experienceYears} năm kinh nghiệm` : null,
                      branchLabels.length > 0 ? branchLabels.join(', ') : null,
                    ]
                      .filter(Boolean)
                      .join(' • ') || 'Lịch khám cập nhật trực tuyến'}
                  </p>

                  <div className="doctor-card__actions">
                    <Link to={`/doctors/${doc.id}`} className="doctor-card__profile">
                      Xem hồ sơ
                    </Link>
                    <Link to={`/doctors/${doc.id}`} className="specialty-card__link specialty-card__link--primary">
                      Xem lịch / Đặt lịch <span aria-hidden="true">→</span>
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>

          <Pagination
            page={currentPage}
            pageSize={PAGE_SIZE}
            total={activeDoctors.length}
            onPageChange={(next) => updateParam('page', String(next))}
            itemLabel="bác sĩ"
            ariaLabel="Phân trang bác sĩ"
          />
        </>
      )}

      <section className="public-support-banner" aria-label="Hỗ trợ chọn bác sĩ">
        <span className="public-support-banner__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M4 12a8 8 0 1 1 8 8H8l-4 3v-5.5A7.7 7.7 0 0 1 4 12Z" />
            <path d="M12 8v4M12 15h.01" />
          </svg>
        </span>
        <div className="public-support-banner__text">
          <strong>Chưa biết nên chọn bác sĩ nào?</strong>
          <p>
            Đội ngũ điều phối y tế hỗ trợ 24/7, giúp bạn chọn đúng bác sĩ theo triệu chứng và
            chuyên khoa phù hợp.
          </p>
        </div>
        <div className="public-support-banner__actions">
          <a className="public-support-banner__phone" href="tel:19006868">
            <span aria-hidden="true">☎</span> 1900 6868
          </a>
          <Link to="/patient/book" className="public-support-banner__cta">
            Tư vấn trực tuyến
          </Link>
        </div>
      </section>
    </PublicLayout>
  );
}
