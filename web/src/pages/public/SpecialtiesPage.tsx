import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import {
  EmptyState,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  Skeleton,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { PublicLayout } from '@/pages/public/PublicLayout';

export function SpecialtiesPage() {
  usePageMeta(
    'Danh sách chuyên khoa',
    'Tra cứu các chuyên khoa khám chữa bệnh và dịch vụ y tế tại MediBook.',
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const keyword = searchParams.get('keyword') ?? '';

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

  const handleKeywordChange = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set('keyword', value);
    } else {
      next.delete('keyword');
    }
    setSearchParams(next, { replace: true });
  };

  return (
    <PublicLayout>
      <PageHeader
        title="Danh sách chuyên khoa"
        subtitle="Chọn chuyên khoa để xem dịch vụ khám và đội ngũ bác sĩ phụ trách"
      />

      <div className="public-filters">
        <div className="public-filters__field">
          <FormField id="specialty-keyword" label="Tìm theo tên hoặc mô tả chuyên khoa">
            <Input
              id="specialty-keyword"
              placeholder="Ví dụ: Tim mạch, Nhi khoa..."
              value={keyword}
              onChange={(e) => handleKeywordChange(e.target.value)}
            />
          </FormField>
        </div>
      </div>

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

      {specialtiesQuery.isSuccess && activeSpecialties.length > 0 && (
        <div className="public-grid">
          {activeSpecialties.map((item) => (
            <article key={item.id} className="public-card">
              <div className="public-card__body">
                <span className="public-card__code">{item.code}</span>
                <h2 className="public-card__title">{item.name}</h2>
                <p className="public-card__desc">{item.description}</p>
              </div>
              <div className="public-card__actions">
                <Link
                  to={`/doctors?specialtyId=${encodeURIComponent(item.id)}`}
                  className="public-section__link"
                >
                  Bác sĩ thuộc khoa
                </Link>
                <Link to={`/specialties/${item.id}`} className="public-section__link">
                  Chi tiết →
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </PublicLayout>
  );
}
