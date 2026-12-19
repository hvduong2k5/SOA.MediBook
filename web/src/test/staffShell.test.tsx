import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { StaffShell } from '@/components';
import { AppProviders } from '@/app/providers';
import { tokenStore } from '@/api/tokenStore';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { ReceptionPatientsPage } from '@/pages/reception/ReceptionPatientsPage';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import type { CurrentUser } from '@/api/types';

const receptionist: CurrentUser = {
  id: 'u1',
  email: 'reception.demo@medibook.local',
  fullName: 'Nguyễn Thu An',
  roles: ['RECEPTIONIST'],
  permissions: [],
  branchId: '20000000-0000-4000-8000-000000000001',
};

function renderShell(user: CurrentUser, path = '/reception/patients', onLogout = vi.fn()) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <StaffShell
        roleLabel={getStaffRoleLabel(user)}
        pageTitle="Tra cứu bệnh nhân"
        navItems={getNavItemsForRole(user, path)}
        user={user}
        onLogout={onLogout}
      >
        <p>Nội dung</p>
      </StaffShell>
    </MemoryRouter>,
  );
}

function StaffShellHarness() {
  const location = useLocation();
  return (
    <StaffShell
      roleLabel={getStaffRoleLabel(receptionist)}
      pageTitle={location.pathname === '/reception/queue' ? 'Tổng quan' : 'Tra cứu bệnh nhân'}
      navItems={getNavItemsForRole(receptionist, location.pathname)}
      user={receptionist}
      onLogout={vi.fn()}
    >
      <p>Nội dung</p>
    </StaffShell>
  );
}

describe('StaffShell — mockup quầy tiếp đón', () => {
  it('hiện brand, tiêu đề trang, pill cơ sở và 6 mục nav lễ tân với Audit đã bật link', async () => {
    renderShell(receptionist);
    expect(screen.getByText('MediBook')).toBeInTheDocument();
    expect(screen.getByText('Menu chính')).toBeInTheDocument();
    expect(screen.getByText('Tra cứu bệnh nhân')).toBeInTheDocument();
    expect(await screen.findByText(/Cơ sở:/)).toHaveTextContent(
      'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    );

    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(within(nav).getAllByRole('link')).toHaveLength(6);
    expect(within(nav).queryByText('Sắp có')).not.toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Audit' })).toHaveAttribute(
      'href',
      '/reception/audit',
    );
    expect(
      within(nav).getByRole('link', { name: 'Bệnh nhân' }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('avatar mở menu đổi mật khẩu/đăng xuất, Escape đóng menu', async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    renderShell(receptionist, '/reception/patients', onLogout);

    const avatar = screen.getByRole('button', { name: 'Tài khoản nhân viên' });
    expect(avatar).toHaveTextContent('NA');
    await user.click(avatar);
    expect(screen.getByRole('menuitem', { name: 'Đổi mật khẩu' })).toHaveAttribute(
      'href',
      '/account/password',
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await user.click(avatar);
    await user.click(screen.getByRole('menuitem', { name: 'Đăng xuất' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('bác sĩ thấy đủ 6 mục điều hướng chuyên môn', () => {
    renderShell(
      { ...receptionist, roles: ['DOCTOR'], fullName: 'BS Trần Văn Nam' },
      '/doctor/queue',
    );
    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(within(nav).getAllByRole('link')).toHaveLength(6);
    for (const label of [
      'Hàng đợi của tôi',
      'Lịch làm việc',
      'Workspace khám',
      'Xét nghiệm',
      'Đơn thuốc',
      'Công bố hồ sơ',
    ]) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('link', { name: 'Hàng đợi của tôi' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Chip cơ sở trên header chỉ dành cho Lễ tân — bác sĩ không hiện.
    expect(screen.queryByText(/Cơ sở:/)).not.toBeInTheDocument();
  });

  it('tên dài chỉ lấy 2 chữ cái đầu/cuối, user rỗng thì ẩn avatar', () => {
    const { rerender } = renderShell({ ...receptionist, fullName: 'Nguyễn Thị Thu Hà' });
    expect(screen.getByRole('button', { name: 'Tài khoản nhân viên' })).toHaveTextContent('NH');

    rerender(
      <MemoryRouter>
        <StaffShell roleLabel="Quầy tiếp đón" pageTitle="Tra cứu bệnh nhân" navItems={[]} user={null}>
          <p>Nội dung</p>
        </StaffShell>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Tài khoản nhân viên' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

function renderPatientsPage() {
  tokenStore.setTokens({
    accessToken: 'mock-access:reception.demo@medibook.local',
    refreshToken: 'mock-refresh:reception.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/patients',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionPatientsPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/reception/patients'] },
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

describe('StaffShell — nối trang', () => {
  it('trang Tra cứu bệnh nhân dùng header mới và không còn nút Đăng xuất trên topbar', async () => {
    renderPatientsPage();

    expect(await screen.findByText('MediBook')).toBeInTheDocument();
    expect(screen.getByText('Menu chính')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đăng xuất' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tài khoản nhân viên' })).toBeInTheDocument();
  });
});

describe('StaffShell — drawer di động', () => {
  it('hamburger mở drawer, backdrop đóng drawer, điều hướng đóng drawer', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/reception/patients']}>
        <Routes>
          <Route path="/reception/patients" element={<StaffShellHarness />} />
          <Route path="/reception/queue-board" element={<StaffShellHarness />} />
        </Routes>
      </MemoryRouter>,
    );

    const toggle = screen.getByRole('button', { name: 'Mở menu điều hướng' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Đóng menu điều hướng' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Bảng hàng đợi' }));
    expect(screen.getByRole('button', { name: 'Mở menu điều hướng' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('đổi route khi menu avatar đang mở thì menu tự đóng', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/reception/patients']}>
        <Routes>
          <Route path="/reception/patients" element={<StaffShellHarness />} />
          <Route path="/reception/queue-board" element={<StaffShellHarness />} />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Tài khoản nhân viên' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Bảng hàng đợi' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
