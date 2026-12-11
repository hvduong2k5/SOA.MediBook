import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

function addDaysFor(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function ddmmyyyyFor(isoDate: string): string {
  const [year = '', month = '', day = ''] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

describe('Public catalog & home (#55)', () => {
  it('requests the first Provider page and reads the OpenAPI catalog DTOs', async () => {
    const responses = {
      hospitals: { hospitalId: 'hospital', hospitalCode: 'H1', hospitalName: 'Bệnh viện hợp đồng', status: 'ACTIVE' },
      branches: { branchId: 'branch', hospitalId: 'hospital', branchCode: 'B1', branchName: 'Cơ sở hợp đồng', country: 'VN', openingHours: {}, status: 'ACTIVE' },
      specialties: { specialtyId: 'specialty', specialtyCode: 'S1', specialtyName: 'Chuyên khoa hợp đồng', status: 'ACTIVE' },
      doctors: { doctorId: 'doctor', doctorCode: 'D1', firstName: 'An', lastName: 'Nguyễn', workStatus: 'ACTIVE' },
    };
    server.use(
      ...Object.entries(responses).map(([resource, data]) =>
        http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/${resource}`, ({ request }) => {
          const query = new URL(request.url).searchParams;
          if (query.get('page') !== '0' || query.has('pageSize') || !query.has('size')) {
            return HttpResponse.json({}, { status: 400 });
          }
          return HttpResponse.json({
            data: [data],
            meta: { page: 0, size: Number(query.get('size')), totalElements: 1, totalPages: 1 },
          });
        }),
      ),
    );

    renderCatalogRoute('/');
    expect((await screen.findAllByText('Bệnh viện hợp đồng')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('Cơ sở hợp đồng')).length).toBeGreaterThan(0);
    expect(await screen.findByText('Chuyên khoa hợp đồng')).toBeInTheDocument();
    expect(await screen.findByText('Nguyễn An')).toBeInTheDocument();
  });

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

  it('renders doctor profile, published schedule and slot grid on DoctorDetailPage', async () => {
    const user = userEvent.setup();
    renderCatalogRoute('/doctors/40000000-0000-4000-8000-000000000001');

    expect(
      await screen.findByRole('heading', { name: 'BS. CKII Nguyễn Minh An' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Nội tổng quát (Chính)')).toBeInTheDocument();
    expect(screen.getByText(/Cơ sở theo lịch công bố/)).toBeInTheDocument();

    // Lịch PUBLISHED: fixture 01:00Z–04:30Z / 06:30Z–10:00Z = 08:00–11:30 / 13:30–17:00 ICT
    expect((await screen.findAllByText(/08:00 – 11:30/)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/13:30 – 17:00/)).length).toBeGreaterThan(0);
    // Week strip phân biệt lịch công bố với slot thật (spec §4)
    expect((await screen.findAllByText('Còn slot')).length).toBeGreaterThan(0);

    const slot = await screen.findByRole('radio', { name: /08:00/ });
    await user.click(slot);

    const cta = await screen.findByRole('link', { name: /Tiếp tục đặt lịch/ });
    expect(cta.getAttribute('href')).toContain(
      'doctorId=40000000-0000-4000-8000-000000000001',
    );
    expect(cta.getAttribute('href')).toContain('date=');

    // Không hiển thị field ngoài contract (spec §5)
    expect(screen.queryByText(/Kinh nghiệm/)).not.toBeInTheDocument();
  });

  it('preserves the selected slot specialty when continuing from a doctor profile', async () => {
    const user = userEvent.setup();
    const doctorId = '40000000-0000-4000-8000-000000000001';
    const specialtyId = '30000000-0000-4000-8000-000000000002';
    const date = new Date().toISOString().slice(0, 10);
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, () => HttpResponse.json({
        data: [{
          date, doctorId, specialtyId, branchId: '20000000-0000-4000-8000-000000000001',
          slots: [{ slotId: 'secondary-slot', startsAt: `${date}T01:00:00Z`, endsAt: `${date}T01:30:00Z`, remainingCapacity: 1 }],
        }],
        meta: { page: 0, size: 100, totalElements: 1, totalPages: 1 },
      })),
    );
    renderCatalogRoute(`/doctors/${doctorId}`);
    await user.click(await screen.findByRole('radio', { name: /08:00/ }));
    const link = await screen.findByRole('link', { name: /Tiếp tục đặt lịch/ });
    const query = new URL(link.getAttribute('href')!, 'http://localhost').searchParams;
    expect(query.get('doctorId')).toBe(doctorId);
    expect(query.get('date')).toBe(date);
    expect(query.get('specialtyId')).toBe(specialtyId);
  });

  it('renders a contract doctor profile without linked specialties or schedules', async () => {
    const doctorId = '40000000-0000-4000-8000-000000000001';
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctors/${doctorId}/specialties`, () =>
        HttpResponse.json({ data: [], meta: { page: 0, size: 0, totalElements: 0, totalPages: 0 } }),
      ),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ data: [], meta: { page: 0, size: 100, totalElements: 0, totalPages: 0 } }),
      ),
    );
    renderCatalogRoute(`/doctors/${doctorId}`);
    expect(await screen.findByRole('heading', { name: 'BS. CKII Nguyễn Minh An' })).toBeInTheDocument();
    expect(await screen.findByText('Chưa có lịch công bố')).toBeInTheDocument();
  });

  it('marks scheduled days without open slots as Hết slot and resets the selected day when filters change', async () => {
    const today = new Date().toISOString().slice(0, 10);
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, () =>
        HttpResponse.json({ data: [], meta: { page: 0, size: 100, totalElements: 0, totalPages: 0 } }),
      ),
    );
    renderCatalogRoute('/doctors/40000000-0000-4000-8000-000000000001');

    // 7 ngày strip luôn có đúng 5 ngày làm việc (Mon–Fri) và 2 ngày không lịch
    expect((await screen.findAllByText('Hết slot')).length).toBe(5);
    expect(screen.getAllByText('Không có lịch').length).toBe(2);
    expect(screen.queryByText('Còn slot')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /08:00/ })).not.toBeInTheDocument();

    // Đổi Từ ngày +2 → selectedDate cũ ngoài range → reset về rangeStart mới
    const newStart = addDaysFor(today, 2);
    fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: newStart } });
    expect(
      await screen.findByText(new RegExp(`Ngày đang chọn: ${ddmmyyyyFor(newStart)}`)),
    ).toBeInTheDocument();

    // Không còn lịch công bố trong khoảng mới → toàn bộ 7 ô "Không có lịch"
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ data: [], meta: { page: 0, size: 100, totalElements: 0, totalPages: 0 } }),
      ),
    );
    fireEvent.change(screen.getByLabelText('Đến ngày'), {
      target: { value: addDaysFor(today, 20) },
    });
    expect((await screen.findAllByText('Không có lịch')).length).toBe(7);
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
          data: [
            {
              specialtyId: '30000000-0000-4000-8000-000000000001',
              specialtyCode: 'NOI_TQ',
              specialtyName: 'Nội tổng quát',
              description: 'Khám sàng lọc',
              status: 'ACTIVE',
            },
          ],
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        });
      }),
    );

    renderCatalogRoute('/specialties');
    expect(await screen.findByText('Không thể tải danh sách chuyên khoa')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Nội tổng quát')).toBeInTheDocument();
  });
});
