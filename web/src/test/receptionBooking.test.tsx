import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { ReceptionBookingPage } from '@/pages/reception/ReceptionBookingPage';
import { mockPatientProfiles } from '@/mocks/fixtures/patientDashboard';
import type { PatientProfile } from '@/api/types';

const demoPatient = mockPatientProfiles[0]!;

function renderBooking(patient?: PatientProfile) {
  tokenStore.setTokens({
    accessToken: 'mock-access:reception.demo@medibook.local',
    refreshToken: 'mock-refresh:reception.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/book',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionBookingPage />
          </RouteGuard>
        ),
      },
      { path: '/reception/patients', element: <div>Danh sách bệnh nhân</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    {
      initialEntries: [
        patient ? { pathname: '/reception/book', state: { patient } } : '/reception/book',
      ],
    },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('ReceptionBookingPage (#64)', () => {
  it('hiển thị panel bệnh nhân đã xác minh', async () => {
    renderBooking(demoPatient);

    expect((await screen.findAllByText('Nguyễn Văn Demo')).length).toBeGreaterThan(0);
    expect(screen.getByText('BN-2026-0001')).toBeInTheDocument();
    expect(screen.getByText('Đã xác minh')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thay đổi bệnh nhân' })).toBeInTheDocument();
  });

  it('khóa cơ sở theo phân công, không có control đổi cơ sở', async () => {
    renderBooking(demoPatient);

    expect(await screen.findAllByText(/Cơ sở 1 — Quận 1/)).not.toHaveLength(0);
    expect(screen.queryByRole('combobox', { name: /cơ sở/i })).not.toBeInTheDocument();
    expect(screen.getByText('SCOPED')).toBeInTheDocument();
  });

  it('khóa bước đặt lịch khi thiếu patientId', async () => {
    renderBooking();

    expect(await screen.findByText('Chưa thể tra cứu')).toBeInTheDocument();
    expect(screen.getByText(/Không thể xác nhận khi thiếu patientId/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận lịch' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Quay lại danh sách bệnh nhân' })).toBeInTheDocument();
  });
});
