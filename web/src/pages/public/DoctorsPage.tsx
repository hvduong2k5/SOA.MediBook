import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '@/api/endpoints/catalog';
import {
  EmptyState,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  Select,
  Skeleton,
  StatusBadge,
} from '@/components';
import { usePageMeta } from '@/lib/seo';
import { PublicLayout } from '@/pages/public/PublicLayout';

export function DoctorsPage() {
  usePageMeta(
    'Danh sách bác sĩ',
    'Tìm kiếm bác sĩ theo chuyên khoa, cơ sở và xem lịch làm việc tại MediBook.',
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const keyword = searchParams.get('keyword') ?? '';
  const specialtyId = searchParams.get('specialtyId') ?? '';
  const branchId = searchParams.get('branchId') ?? '';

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
    setSearchParams(next, { replace: true });
  };

  const specialties = (specialtiesQuery.data?.items ?? []).filter((s) => s.status === 'ACTIVE');
  const branches = (branchesQuery.data?.items ?? []).filter((b) => b.status === 'ACTIVE');
  const activeDoctors = (doctorsQuery.data?.items ?? []).filter((d) => d.status === 'ACTIVE');

  const specialtyNameMap = new Map(specialties.map((s) => [s.id, s.name]));
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  return (
    <PublicLayout>
      <PageHeader
        title="Đội ngũ bác sĩ"
        subtitle="Lọc theo chuyên khoa, cơ sở phòng khám hoặc tên bác sĩ"
      />

      <div className="public-filters">
        <div className="public-filters__field">
          <FormField id="doctor-keyword" label="Tìm theo tên bác sĩ">
            <Input
              id="doctor-keyword"
              placeholder="Ví dụ: Nguyễn Minh An..."
              value={keyword}
              onChange={(e) => updateParam('keyword', e.target.value)}
            />
          </FormField>
        </div>

        <div className="public-filters__field">
          <FormField id="doctor-specialty" label="Chuyên khoa">
            <Select
              id="doctor-specialty"
              value={specialtyId}
              onChange={(e) => updateParam('specialtyId', e.target.value)}
              options={[
                { value: '', label: 'Tất cả chuyên khoa' },
                ...specialties.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          </FormField>
        </div>

        <div className="public-filters__field">
          <FormField id="doctor-branch" label="Cơ sở">
            <Select
              id="doctor-branch"
              value={branchId}
              onChange={(e) => updateParam('branchId', e.target.value)}
              options={[
                { value: '', label: 'Tất cả cơ sở' },
                ...branches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          </FormField>
        </div>
      </div>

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

      {doctorsQuery.isSuccess && activeDoctors.length > 0 && (
        <div className="public-grid">
          {activeDoctors.map((doc) => {
            const specLabels = doc.specialtyIds
              .map((id) => specialtyNameMap.get(id))
              .filter(Boolean)
              .join(', ');
            const branchLabels = doc.branchIds
              .map((id) => branchNameMap.get(id))
              .filter(Boolean)
              .join(', ');

            return (
              <article key={doc.id} className="public-card">
                <div className="public-card__body">
                  <span className="public-card__code">{doc.title ?? 'Bác sĩ'}</span>
                  <h2 className="public-card__title">{doc.fullName}</h2>
                  {specLabels && <p className="public-card__meta">Chuyên khoa: {specLabels}</p>}
                  {branchLabels && <p className="public-card__meta">Cơ sở: {branchLabels}</p>}
                  <p className="public-card__desc">{doc.bio}</p>
                </div>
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
            );
          })}
        </div>
      )}
    </PublicLayout>
  );
}
