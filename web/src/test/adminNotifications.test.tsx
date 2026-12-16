import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminNotificationsPage } from '@/pages/admin/AdminNotificationsPage';

function renderAdminNotificationsPage(email = 'admin.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/admin/notifications',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <AdminNotificationsPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
      { path: '/reception/queue-board', element: <h1>Bảng hàng đợi & điều phối</h1> },
    ],
    { initialEntries: ['/admin/notifications'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('AdminNotificationsPage (#88)', () => {
  it('hiển thị trạng thái kênh gửi, job nhắc nhở và preview template', async () => {
    const user = userEvent.setup();
    renderAdminNotificationsPage();

    expect(
      await screen.findByRole('heading', { name: 'Thông báo và nhắc nhở' }),
    ).toBeInTheDocument();
    expect(screen.getByText('AD05')).toBeInTheDocument();

    const strip = screen.getByLabelText('Trạng thái kênh gửi');
    expect(await within(strip).findByText('Email')).toBeInTheDocument();
    expect(within(strip).getByText('SMS')).toBeInTheDocument();

    const jobsSection = screen.getByLabelText('Danh sách job nhắc nhở');
    expect(await within(jobsSection).findByText('RM-001')).toBeInTheDocument();
    expect(within(jobsSection).getByText('RM-003')).toBeInTheDocument();

    // Contract không có operation hủy job nên UI không còn nút hủy (tránh gọi đường dẫn không tồn tại)
    const rm1Row = within(jobsSection).getByText('RM-001').closest('tr')!;
    expect(within(rm1Row).queryByRole('button', { name: 'Hủy job' })).not.toBeInTheDocument();

    // Xem delivery logs của RM-003
    const rm3Row = within(jobsSection).getByText('RM-003').closest('tr')!;
    await user.click(within(rm3Row).getByRole('button', { name: 'Log gửi' }));
    const deliverySection = await screen.findByLabelText('Nhật ký gửi thông báo');
    expect(await within(deliverySection).findByText('SMS_GATEWAY_TIMEOUT')).toBeInTheDocument();

    // Xem attempts của RM-003 trong drawer/modal
    await user.click(screen.getByRole('tab', { name: /Nhắc nhở/ }));
    const jobsSection2 = screen.getByLabelText('Danh sách job nhắc nhở');
    const rm3Row2 = within(jobsSection2).getByText('RM-003').closest('tr')!;
    await user.click(within(rm3Row2).getByRole('button', { name: 'Xem attempts' }));
    const attemptsDialog = await screen.findByRole('dialog');
    expect(within(attemptsDialog).getByText(/Lịch sử attempts/)).toBeInTheDocument();
    expect(await within(attemptsDialog).findByText(/Attempt #1/)).toBeInTheDocument();
    expect(within(attemptsDialog).getByText(/SMS_GATEWAY_TIMEOUT/)).toBeInTheDocument();
  });

  it('bật/tắt kênh gửi, chỉnh template và lọc audit log', async () => {
    const user = userEvent.setup();
    renderAdminNotificationsPage();

    await user.click(await screen.findByRole('tab', { name: 'Kênh gửi' }));
    const channelSection = await screen.findByLabelText('Bảng kênh gửi');
    const toggleButtons = await within(channelSection).findAllByRole('button', { name: 'Tắt kênh' });
    await user.click(toggleButtons[0]!);
    expect(await screen.findByText(/Đã tắt kênh Email/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Template' }));
    await user.click(screen.getByRole('button', { name: 'Lưu template' }));
    expect(await screen.findByText(/Đã lưu mẫu thông báo và ghi nhận audit log/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Audit' }));
    const auditSection = await screen.findByLabelText('Nhật ký kiểm toán thông báo');
    await user.selectOptions(within(auditSection).getByLabelText('Kênh'), 'EMAIL');
    expect(await within(auditSection).findByText(/DISABLE_CHANNEL/)).toBeInTheDocument();
  });

  it('chặn role không phải ADMIN truy cập /admin/notifications', async () => {
    renderAdminNotificationsPage('reception.demo@medibook.local');
    expect(
      await screen.findByRole('heading', { name: 'Bảng hàng đợi & điều phối' }),
    ).toBeInTheDocument();
  });
});
