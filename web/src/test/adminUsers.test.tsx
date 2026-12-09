import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminUsersPage } from '@/pages/admin/AdminUsersPage';

function renderAdminUsersPage(email = 'admin.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/admin/users',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <AdminUsersPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/admin/users'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('AdminUsersPage (deferred Identity administration)', () => {
  it('shows the deferred notice without rendering account or session data', async () => {
    renderAdminUsersPage();

    expect(await screen.findByRole('heading', { name: 'Người dùng và quyền' })).toBeInTheDocument();
    expect(screen.getByText(/Các thao tác quản trị IAM chưa nằm trong phạm vi triển khai/)).toBeInTheDocument();
    expect(screen.getByText(/Trang này không gửi yêu cầu tới Identity Service/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('blocks users without the ADMIN role', async () => {
    renderAdminUsersPage('doctor.demo@medibook.local');

    expect(await screen.findByText(/Không có quyền truy cập/i)).toBeInTheDocument();
  });
});