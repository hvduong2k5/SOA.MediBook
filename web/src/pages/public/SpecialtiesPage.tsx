import { useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Pagination,
  Skeleton,
  StatusBadge,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { PublicLayout } from '@/pages/public/PublicLayout';
import { SpecialtyIcon } from '@/pages/public/SpecialtyIcon';

const PAGE_SIZE = 8;

type SortKey = 'default' | 'name-asc' | 'name-desc';

export function SpecialtiesPage() {
  usePageMeta(
    'Danh sách chuyên khoa',
    'Tra cứu các chuyên khoa khám chữa bệnh và dịch vụ y tế tại MediBook.',
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const keyword = searchParams.get('keyword') ?? '';
  const sort = (searchParams.get('sort') as SortKey | null) ?? 'default';
  const requestedPage = Math.max(1, Number(searchParams.get('page') ?? 1) || 1);
  const searchRef = useRef<HTMLInputElement>(null);

  const specialtiesQuery = useQuery({
    queryKey: ['catalog', 'specialties', keyword],
    queryFn: () =>
      catalogApi.listSpecialties({
        page: 1,
        pageSize: 50,
        keyword: keyword.trim() || undefined,
      }),
  });

  const activeSpecialties = (specialtiesQuery.data?.items ?? []).filter(
    (s) => s.status === 'ACTIVE',
  );

  const sorted = [...activeSpecialties];
  if (sort === 'name-asc') sorted.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  if (sort === 'name-desc') sorted.sort((a, b) => b.name.localeCompare(a.name, 'vi'));

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(requestedPage, totalPages);
  const pageItems = sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const updateParam = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
    setSearchParams(next, { replace: true });
  };

  const clearFilters = () => {
    const next = new URLSearchParams();
    setSearchParams(next, { replace: true });
    searchRef.current?.focus();
  };

  return (
    <PublicLayout>
      <nav className="public-breadcrumb" aria-label="Đường dẫn">
        <Link to="/">Trang chủ</Link>
        <span aria-hidden="true">›</span>
        <span aria-current="page">Chuyên khoa</span>
      </nav>

      <section className="public-page-hero" aria-labelledby="specialties-title">
        <div className="public-page-hero__content">
          <span className="public-page-hero__badge">Cổng thông tin chuyên khoa</span>
          <h1 id="specialties-title" className="public-page-hero__title">
            Khám theo chuyên khoa
          </h1>
          <p className="public-page-hero__subtitle">
            Tìm chuyên khoa phù hợp với nhu cầu chăm sóc sức khỏe của bạn.
          </p>
        </div>
        <div className="public-page-hero__trust">
          <span className="public-page-hero__trust-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M12 3 5 6v6c0 4.5 3 7.7 7 9 4-1.3 7-4.5 7-9V6l-7-3Z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </span>
          <span>Danh mục chuyên khoa chính quy • Khám chữa bệnh theo tiêu chuẩn Bộ Y tế</span>
        </div>
      </section>

      <form
        className="public-filter-card"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          searchRef.current?.focus();
        }}
      >
        <div className="public-filter-card__row">
          <div className="public-search-field">
            <span className="public-search-field__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="11" cy="11" r="6.5" />
                <path d="m16 16 4 4" />
              </svg>
            </span>
            <Input
              id="specialty-keyword"
              ref={searchRef}
              className="public-search-field__input"
              aria-label="Tìm theo tên hoặc mô tả chuyên khoa"
              placeholder="Tìm theo tên hoặc mã chuyên khoa..."
              value={keyword}
              onChange={(e) => updateParam({ keyword: e.target.value || null, page: null })}
            />
          </div>

          <span className="public-status-pill">
            <i aria-hidden="true" />
            Trạng thái: <strong>Đang hoạt động (ACTIVE)</strong>
          </span>

          <Button type="submit" className="public-filter-card__submit">
            Tìm kiếm
          </Button>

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
            <span aria-hidden="true">≡</span> Hiển thị {pageItems.length} chuyên khoa phù hợp
          </span>
          <label className="public-sort">
            Sắp xếp:
            <select
              aria-label="Sắp xếp chuyên khoa"
              value={sort}
              onChange={(e) => updateParam({ sort: e.target.value, page: null })}
            >
              <option value="default">Mặc định</option>
              <option value="name-asc">Tên A → Z</option>
              <option value="name-desc">Tên Z → A</option>
            </select>
          </label>
        </div>
      </form>

      {specialtiesQuery.isLoading && <Skeleton height="160px" />}

      {specialtiesQuery.isError && (
        <ErrorState
          title="Không thể tải danh sách chuyên khoa"
          onRetry={() => void specialtiesQuery.refetch()}
        />
      )}

      {specialtiesQuery.isSuccess && activeSpecialties.length === 0 && (
        <EmptyState
          title="Không tìm thấy chuyên khoa phù hợp"
          description="Thử thay đổi từ khóa tìm kiếm hoặc xem toàn bộ chuyên khoa."
        />
      )}

      {specialtiesQuery.isSuccess && pageItems.length > 0 && (
        <>
          <div className="specialty-grid">
            {pageItems.map((item) => (
              <article key={item.id} className="specialty-card">
                <div className="specialty-card__top">
                  <span className="specialty-card__icon">
                    <SpecialtyIcon code={item.code} name={item.name} />
                  </span>
                  <div className="specialty-card__meta">
                    <StatusBadge label="Hoạt động" tone="success" icon="●" />
                    <span className="specialty-card__code">MÃ: {item.code}</span>
                  </div>
                </div>

                <h2 className="specialty-card__title">{item.name}</h2>
                <p className="specialty-card__desc">{item.description}</p>

                <div className="specialty-card__actions">
                  <Link to={`/specialties/${item.id}`} className="specialty-card__link">
                    Chi tiết
                  </Link>
                  <Link
                    to={`/doctors?specialtyId=${encodeURIComponent(item.id)}`}
                    className="specialty-card__link specialty-card__link--primary"
                  >
                    Xem bác sĩ <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </article>
            ))}
          </div>

          <Pagination
            page={currentPage}
            pageSize={PAGE_SIZE}
            total={sorted.length}
            onPageChange={(next) => updateParam({ page: String(next) })}
            itemLabel="chuyên khoa"
            ariaLabel="Phân trang chuyên khoa"
          />
        </>
      )}

      <section className="public-support-banner" aria-label="Hỗ trợ chọn chuyên khoa">
        <span className="public-support-banner__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M4 12a8 8 0 1 1 8 8H8l-4 3v-5.5A7.7 7.7 0 0 1 4 12Z" />
            <path d="M12 8v4M12 15h.01" />
          </svg>
        </span>
        <div className="public-support-banner__text">
          <strong>Bạn cần hỗ trợ chọn chuyên khoa phù hợp?</strong>
          <p>
            Đội ngũ điều phối y tế sẵn sàng tư vấn luồng điều trị chính 24/7, giúp bạn đặt lịch
            đúng bác sĩ chuyên khoa.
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
