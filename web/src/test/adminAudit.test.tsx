import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminAuditPage } from '@/pages/admin/AdminAuditPage';

function renderAdminAuditPage(email = 'admin.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/admin/audit',
        element: (
          <RouteGuard roles={['ADMIN', 'RECEPTIONIST']}>
            <AdminAuditPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
      { path: '/doctor/queue', element: <h1>Hàng đợi được phân công</h1> },
    ],
    { initialEntries: ['/admin/audit'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('AdminAuditPage (#89 — F111 & OUT F098–F105/F112)', () => {
  it('Admin xem GLOBAL audit qua 6 tab service, lọc action và không hiển thị KPI mock', async () => {
    const user = userEvent.setup();
    renderAdminAuditPage('admin.demo@medibook.local');

    expect(
      await screen.findByRole('heading', { name: 'Nhật ký kiểm toán vận hành' }),
    ).toBeInTheDocument();
    expect(screen.getByText('AD06')).toBeInTheDocument();
    expect(document.body.textContent).toContain(
      'Áp dụng cho ADMIN và RECEPTIONIST (BRANCH) theo phạm vi quyền được gán',
    );
    expect(screen.queryByText(/Thống kê KPI & biểu đồ \(F098–F105, F112\): Deferred/)).not.toBeInTheDocument();
    expect(screen.getByText('Scope: GLOBAL')).toBeInTheDocument();

    const auditPanel = screen.getByLabelText('Audit gần đây');
    expect(await within(auditPanel).findByText('QUEUE_DISPATCH')).toBeInTheDocument();
    expect(within(auditPanel).getByText('UPDATE_QUEUE_POLICY')).toBeInTheDocument();

    // Mở drawer chi tiết bản ghi đầu tiên
    const detailButtons = await within(auditPanel).findAllByRole('button', {
      name: 'Xem chi tiết',
    });
    await user.click(detailButtons[0]!);
    const detailDialog = await screen.findByRole('dialog');
    expect(within(detailDialog).getByText(/Chi tiết bản ghi Audit/)).toBeInTheDocument();
    expect(within(detailDialog).getByText(/QUEUE_DISPATCH/)).toBeInTheDocument();
    await user.click(within(detailDialog).getByRole('button', { name: 'Đóng' }));

    // Chuyển tab Identity & Provider
    await user.click(screen.getByRole('tab', { name: 'Provider' }));
    expect(await within(auditPanel).findByText('PUBLISH_SCHEDULE')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Identity' }));
    expect(await within(auditPanel).findByText('LOGIN_SUCCESS')).toBeInTheDocument();

    // Lọc theo hành động
    await user.type(screen.getByLabelText('Hành động'), 'SET_USER_STATUS');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(await within(auditPanel).findByText('SET_USER_STATUS')).toBeInTheDocument();
    expect(within(auditPanel).queryByText('LOGIN_SUCCESS')).not.toBeInTheDocument();
  });

  it('Receptionist chỉ xem BRANCH scope và không thấy tab Identity/Clinical/Notification', async () => {
    renderAdminAuditPage('reception.demo@medibook.local');

    expect(await screen.findByText('Scope: BRANCH')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Identity' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Clinical' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Notification' })).not.toBeInTheDocument();

    const auditPanel = screen.getByLabelText('Audit gần đây');
    expect(await within(auditPanel).findByText('QUEUE_DISPATCH')).toBeInTheDocument();
    // UPDATE_QUEUE_POLICY thuộc CS2-HN nên bị lọc theo BRANCH
    expect(within(auditPanel).queryByText('UPDATE_QUEUE_POLICY')).not.toBeInTheDocument();
  });

  it('chặn DOCTOR và PATIENT truy cập /admin/audit', async () => {
    renderAdminAuditPage('doctor.demo@medibook.local');
    expect(
      await screen.findByRole('heading', { name: 'Hàng đợi được phân công' }),
    ).toBeInTheDocument();
  });
});
