import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { AuthProvider } from '@/features/auth/AuthContext';
import { HomePage } from '@/pages/HomePage';
import { SpecialtiesPage } from '@/pages/public/SpecialtiesPage';
import { SpecialtyDetailPage } from '@/pages/public/SpecialtyDetailPage';
import { DoctorsPage } from '@/pages/public/DoctorsPage';
import { DoctorDetailPage } from '@/pages/public/DoctorDetailPage';

function renderCatalogRoute(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/specialties" element={<SpecialtiesPage />} />
            <Route path="/specialties/:specialtyId" element={<SpecialtyDetailPage />} />
            <Route path="/doctors" element={<DoctorsPage />} />
            <Route path="/doctors/:doctorId" element={<DoctorDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe('Public catalog & home (#55)', () => {
  it('allows Guest to browse HomePage without login and hides INACTIVE doctors', async () => {
    renderCatalogRoute('/');

    expect(await screen.findByText('Nội tổng quát')).toBeInTheDocument();
    expect(await screen.findByText('BS. CKII Nguyễn Minh An')).toBeInTheDocument();
    expect((await screen.findAllByText(/Cơ sở 1 — Quận 1/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Ngừng Hoạt Động/)).not.toBeInTheDocument();
  });

  it('filters specialties by keyword and opens SpecialtyDetailPage with services & doctors', async () => {
    const user = userEvent.setup();
    renderCatalogRoute('/specialties');

    expect(await screen.findByText('Tim mạch')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Tìm theo tên hoặc mô tả chuyên khoa'), 'Tim');

    await waitFor(() => {
      expect(screen.getByText('Tim mạch')).toBeInTheDocument();
      expect(screen.queryByText('Nhi khoa')).not.toBeInTheDocument();
    });

    const detailLinks = screen.getAllByRole('link', { name: /Chi tiết/ });
    const firstDetailLink = detailLinks[0];
    expect(firstDetailLink).toBeDefined();
    if (firstDetailLink) {
      await user.click(firstDetailLink);
    }

    expect(await screen.findByText('Khám chuyên khoa Tim mạch')).toBeInTheDocument();
    expect(await screen.findByText('ThS. BS Trần Thu Hà')).toBeInTheDocument();
  });

  it('supports shareable deep-link query params on DoctorsPage and shows EmptyState on no match', async () => {
    renderCatalogRoute('/doctors?specialtyId=30000000-0000-4000-8000-000000000002');

    expect(await screen.findByText('ThS. BS Trần Thu Hà')).toBeInTheDocument();
    expect(screen.queryByText('BS. Lê Quốc Bảo')).not.toBeInTheDocument();

    renderCatalogRoute('/doctors?keyword=khong-ton-tai-xyz');
    expect(await screen.findByText('Không tìm thấy bác sĩ phù hợp')).toBeInTheDocument();
  });

  it('loads doctor availability schedule on DoctorDetailPage and toggles day/week view', async () => {
    const user = userEvent.setup();
    renderCatalogRoute('/doctors/40000000-0000-4000-8000-000000000001');

    expect(await screen.findByRole('heading', { name: 'BS. CKII Nguyễn Minh An' })).toBeInTheDocument();
    expect(await screen.findByText(/08:00 – 11:30/)).toBeInTheDocument();
    expect(screen.getByText(/13:30 – 17:00/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Theo ngày' }));
    await waitFor(() => {
      expect(screen.getByText('Lịch làm việc (Theo ngày)')).toBeInTheDocument();
    });
  });

  it('renders ErrorState with retry on API failure and recovers on retry', async () => {
    const user = userEvent.setup();
    let failedOnce = false;

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/specialties`, () => {
        if (!failedOnce) {
          failedOnce = true;
          return HttpResponse.json(
            { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Tạm thời gián đoạn.' },
            { status: 503 },
          );
        }
        return HttpResponse.json({
          items: [
            {
              id: '30000000-0000-4000-8000-000000000001',
              code: 'NOI_TQ',
              name: 'Nội tổng quát',
              description: 'Khám sàng lọc',
              status: 'ACTIVE',
            },
          ],
          page: 1,
          pageSize: 20,
          total: 1,
        });
      }),
    );

    renderCatalogRoute('/specialties');
    expect(await screen.findByText('Không thể tải danh sách chuyên khoa')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Nội tổng quát')).toBeInTheDocument();
  });
});
