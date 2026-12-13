import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminStatisticsPage } from '@/pages/admin/AdminStatisticsPage';

function renderAdminStatisticsPage(email = 'admin.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/admin/statistics',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <AdminStatisticsPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/admin/statistics'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('AdminStatisticsPage', () => {
  it('hiển thị thống kê bệnh nhân, lịch hẹn, hàng đợi và lượt khám theo bác sĩ', async () => {
    renderAdminStatisticsPage();

    expect(
      await screen.findByRole('heading', { name: 'Thống kê vận hành' }),
    ).toBeInTheDocument();

    const patientsSection = screen.getByLabelText('Bệnh nhân theo trạng thái');
    expect(
      await within(patientsSection).findByText('ACTIVE', {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(within(patientsSection).getByText('12')).toBeInTheDocument();

    const appointmentsSection = screen.getByLabelText('Lịch hẹn theo ngày');
    expect(
      await within(appointmentsSection).findByText('2030-01-05', {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(within(appointmentsSection).getByText(/CONFIRMED: 1/)).toBeInTheDocument();

    const waitSection = screen.getByLabelText('Thời gian chờ hàng đợi');
    const waitMinutes = await within(waitSection).findAllByText('20.0 phút', {}, { timeout: 8000 });
    expect(waitMinutes.length).toBeGreaterThan(0);

    const clinicalSection = screen.getByLabelText('Lượt khám hoàn tất theo bác sĩ');
    expect(
      await within(clinicalSection).findByText(
        '40000000-0000-4000-8000-000000000001',
        {},
        { timeout: 8000 },
      ),
    ).toBeInTheDocument();
    expect(await within(clinicalSection).findByText('3', {}, { timeout: 8000 })).toBeInTheDocument();
  });
});
