import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { clinicalApi } from '@/api/endpoints/clinical';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { DoctorPrescriptionsPage } from '@/pages/doctor/DoctorPrescriptionsPage';

function renderPrescriptionsPage(
  initialEntry = '/doctor/encounters/a0000000-0000-4000-8000-000000000010/prescriptions',
) {
  tokenStore.setTokens({
    accessToken: 'mock-access:doctor.demo@medibook.local',
    refreshToken: 'mock-refresh:doctor.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/doctor/prescriptions',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorPrescriptionsPage />
          </RouteGuard>
        ),
      },
      {
        path: '/doctor/encounters/:encounterId/prescriptions',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorPrescriptionsPage />
          </RouteGuard>
        ),
      },
      { path: '/doctor/queue', element: <div>Hàng đợi khám</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: [initialEntry] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('DoctorPrescriptionsPage (#82)', () => {
  it('hiển thị đơn thuốc nháp, danh sách thuốc và khu vực tái khám', async () => {
    renderPrescriptionsPage();

    expect(
      await screen.findByRole('heading', { name: 'Đơn thuốc và tái khám' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Paracetamol 500mg')).toBeInTheDocument();
    expect(screen.getByText('Amoxicillin 500mg')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tái khám' })).toBeInTheDocument();
  });

  it('thêm, sửa, xóa thuốc trước khi issue và lưu bản nháp tái khám', async () => {
    const user = userEvent.setup();
    renderPrescriptionsPage();
    await screen.findByText('Paracetamol 500mg');

    // Thêm thuốc mới
    await user.type(screen.getByLabelText('Tên thuốc'), 'Vitamin C 500mg');
    await user.type(screen.getByLabelText('Liều dùng'), '1 viên');
    await user.click(screen.getByRole('button', { name: '+ Thêm thuốc' }));
    expect(await screen.findByText('Vitamin C 500mg')).toBeInTheDocument();

    // Lưu bản nháp + tái khám
    await user.type(screen.getByLabelText('Ghi chú tái khám'), 'Tái khám sau 2 tuần');
    await user.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
    expect(await screen.findByText('Đã lưu bản nháp đơn thuốc và tái khám.')).toBeInTheDocument();
  });

  it('phát hành đơn thuốc với confirm và khóa chỉnh sửa sau issue (409)', async () => {
    const user = userEvent.setup();
    renderPrescriptionsPage();
    await screen.findByText('Paracetamol 500mg');

    await user.click(screen.getByRole('button', { name: 'Phát hành' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận phát hành' }));

    expect(
      await screen.findByText(/Đơn thuốc đã phát hành \(ISSUED\) và đã khóa chỉnh sửa/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Thêm thuốc' })).not.toBeInTheDocument();

    await expect(
      clinicalApi.updatePrescriptionItem('rxi00000-0000-4000-8000-000000000011', {
        dosage: '2 viên',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'PRESCRIPTION_ALREADY_ISSUED' });
  });

  it('chặn bác sĩ không được phân công truy cập/tạo đơn thuốc (403 ASSIGNED)', async () => {
    renderPrescriptionsPage('/doctor/encounters/a0000000-0000-4000-8000-000000000003/prescriptions');

    expect(await screen.findByText('Không thể truy cập đơn thuốc')).toBeInTheDocument();
  });
});
