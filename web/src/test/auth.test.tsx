import { http, HttpResponse } from 'msw';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { env } from '@/lib/env';
import { server } from '@/mocks/server';
import { ChangePasswordPage } from '@/pages/auth/ChangePasswordPage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { RegisterPage } from '@/pages/auth/RegisterPage';
import { RoleLandingPage } from '@/pages/RoleLandingPage';

function renderAt(initialPath: string) {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      {
        path: '/account/password',
        element: (
          <RouteGuard>
            <ChangePasswordPage />
          </RouteGuard>
        ),
      },
      {
        path: '/patient/dashboard',
        element: (
          <RouteGuard roles={['PATIENT']}>
            <RoleLandingPage shell="patient" title="Dashboard bệnh nhân" subtitle="Patient" />
          </RouteGuard>
        ),
      },
      {
        path: '/doctor/queue',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <RoleLandingPage shell="staff" title="Bảng hàng đợi bác sĩ" subtitle="Doctor" />
          </RouteGuard>
        ),
      },
      {
        path: '/reception/queue-board',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <RoleLandingPage shell="staff" title="Bảng hàng đợi & điều phối" subtitle="Reception" />
          </RouteGuard>
        ),
      },
      {
        path: '/admin/catalog',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <RoleLandingPage shell="staff" title="Quản lý cơ sở & danh mục nguồn lực" subtitle="Admin" />
          </RouteGuard>
        ),
      },
      {
        path: '/admin/users',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <RoleLandingPage shell="staff" title="Quản trị người dùng & quyền" subtitle="Admin" />
          </RouteGuard>
        ),
      },
    ],
    { initialEntries: [initialPath] },
  );

  return render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('Auth flow (#53)', () => {
  it.each([
    ['patient.demo@medibook.local', 'Dashboard bệnh nhân'],
    ['doctor.demo@medibook.local', 'Bảng hàng đợi bác sĩ'],
    ['reception.demo@medibook.local', 'Bảng hàng đợi & điều phối'],
    ['admin.demo@medibook.local', 'Quản lý cơ sở & danh mục nguồn lực'],
  ])('logs in %s and redirects to role landing (%s)', async (email, heading) => {
    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText(/Email/i), email);
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'demo-pass-123');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
  });

  it('maps 401 and 429 errors by code on login', async () => {
    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText(/Email/i), 'patient.demo@medibook.local');
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByText('Email hoặc mật khẩu không đúng.')).toBeInTheDocument();

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/auth/login`, () =>
        HttpResponse.json(
          { status: 429, code: 'RATE_LIMITED', detail: 'Too fast' },
          { status: 429, headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '15' } },
        ),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText(/thử lại sau 15 giây/i)).toBeInTheDocument();
  });

  it('handles 409 duplicate email on minimal register', async () => {
    const user = userEvent.setup();
    renderAt('/register');

    await user.type(screen.getByLabelText(/Họ và tên/i), 'Bệnh nhân Test');
    await user.type(screen.getByLabelText(/Email/i), 'patient.demo@medibook.local');
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));

    expect(await screen.findByText('Email này đã được đăng ký.')).toBeInTheDocument();
  });

  it('admin hết phiên ở trang Người dùng rồi đăng nhập lại vẫn vào trang Danh mục', async () => {
    const user = userEvent.setup();
    renderAt('/admin/users');

    // Chưa đăng nhập: RouteGuard đưa về login kèm state.from = /admin/users
    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/i), 'admin.demo@medibook.local');
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'demo-pass-123');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    // Nhân viên luôn về role home, không quay lại trang cũ
    expect(
      await screen.findByRole('heading', { name: 'Quản lý cơ sở & danh mục nguồn lực' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Quản trị người dùng & quyền' }),
    ).not.toBeInTheDocument();
  });

  it('guards protected routes and redirects to role home on role mismatch', async () => {
    const user = userEvent.setup();
    renderAt('/admin/catalog');

    // Unauthenticated redirects to login
    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();

    // Login as PATIENT -> redirected back to /admin/catalog -> bounced to patient home
    await user.type(screen.getByLabelText(/Email/i), 'patient.demo@medibook.local');
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'demo-pass-123');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(
      await screen.findByRole('heading', { name: 'Dashboard bệnh nhân' }),
    ).toBeInTheDocument();
  });

  it('logs out and clears session tokens', async () => {
    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText(/Email/i), 'patient.demo@medibook.local');
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'demo-pass-123');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByRole('heading', { name: 'Dashboard bệnh nhân' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Tài khoản bệnh nhân' }));
    await user.click(screen.getByRole('menuitem', { name: 'Đăng xuất' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    });
    expect(window.sessionStorage.getItem('medibook.rt')).toBeNull();
  });
});
