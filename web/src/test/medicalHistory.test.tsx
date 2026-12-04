import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { MedicalHistoryPage } from '@/pages/patient/MedicalHistoryPage';

function renderMedicalHistory(initialEntry = '/patient/history') {
  tokenStore.setTokens({
    accessToken: 'mock-access:patient.demo@medibook.local',
    refreshToken: 'mock-refresh:patient.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/patient/history',
        element: (
          <RouteGuard roles={['PATIENT']}>
            <MedicalHistoryPage />
          </RouteGuard>
        ),
      },
      { path: '/patient/dashboard', element: <div>Dashboard</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: [initialEntry] },
  );

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('MedicalHistoryPage (#62)', () => {
  it('loads only SELF published encounters and switches across all 5 clinical tabs', async () => {
    const user = userEvent.setup();
    renderMedicalHistory();

    await waitFor(() => {
      expect(screen.getByText('Nội tổng quát')).toBeInTheDocument();
    });

    // Should show only SELF PUBLISHED encounters (hide DRAFT & other patient)
    expect(screen.getByText('Tim mạch')).toBeInTheDocument();
    expect(screen.queryByText('Hồ sơ nháp chưa công bố.')).not.toBeInTheDocument();
    expect(screen.queryByText('Hồ sơ bệnh nhân khác (không được lộ).')).not.toBeInTheDocument();

    // Summary tab active by default
    expect(
      await screen.findByText('Huyết áp ổn định, tiếp tục duy trì chế độ ăn nhạt và tập thể dục nhẹ.'),
    ).toBeInTheDocument();

    // Diagnosis tab
    await user.click(screen.getByRole('tab', { name: 'Chẩn đoán' }));
    await waitFor(() => {
      expect(screen.getByText(/I10 — Tăng huyết áp độ 1/i)).toBeInTheDocument();
    });

    // Lab results tab (unit, referenceRange, verify status)
    await user.click(screen.getByRole('tab', { name: 'Kết quả xét nghiệm' }));
    await waitFor(() => {
      expect(screen.getByText('Glucose máu lúc đói')).toBeInTheDocument();
    });
    expect(screen.getByText('3.9 - 6.1')).toBeInTheDocument();
    expect(screen.getAllByText('mmol/L').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Đã xác nhận (FINAL)').length).toBeGreaterThan(0);

    // Prescription tab
    await user.click(screen.getByRole('tab', { name: 'Đơn thuốc' }));
    await waitFor(() => {
      expect(screen.getByText('Amlodipine')).toBeInTheDocument();
    });
    expect(screen.getByText('Uống sau ăn sáng.')).toBeInTheDocument();

    // Follow-up tab
    await user.click(screen.getByRole('tab', { name: 'Tái khám' }));
    await waitFor(() => {
      expect(screen.getByText(/Tái khám kiểm tra huyết áp/i)).toBeInTheDocument();
    });
  });

  it('blocks unpublished or other-patient encounters with not-published notice and leaks nothing', async () => {
    renderMedicalHistory('/patient/history?encounterId=a0000000-0000-4000-8000-000000000003');

    await waitFor(() => {
      expect(screen.getByText('Hồ sơ khám chưa công bố')).toBeInTheDocument();
    });
    expect(screen.queryByText('Chẩn đoán riêng tư bệnh nhân khác')).not.toBeInTheDocument();

    renderMedicalHistory('/patient/history?encounterId=a0000000-0000-4000-8000-000000000099');
    await waitFor(() => {
      expect(screen.getAllByText('Hồ sơ khám chưa công bố').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('Chẩn đoán riêng tư bệnh nhân khác')).not.toBeInTheDocument();
  });
});
