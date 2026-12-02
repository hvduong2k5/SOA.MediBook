import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { StaffShell } from '@/components';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import type { CurrentUser } from '@/api/types';

const receptionist: CurrentUser = {
  id: 'u1',
  email: 'reception.demo@medibook.local',
  fullName: 'Nguyễn Thu An',
  roles: ['RECEPTIONIST'],
  permissions: [],
  branchId: 'b1',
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

describe('StaffShell — mockup quầy tiếp đón', () => {
  it('hiện brand, tiêu đề trang, pill cơ sở và 9 mục nav với 5 mục Sắp có', () => {
    renderShell(receptionist);
    expect(screen.getByText('MediBook')).toBeInTheDocument();
    expect(screen.getByText('Menu chính')).toBeInTheDocument();
    expect(screen.getByText('Tra cứu bệnh nhân')).toBeInTheDocument();
    expect(screen.getByText(/Cơ sở:/)).toHaveTextContent('Đà Nẵng');

    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(within(nav).getAllByRole('link')).toHaveLength(4);
    expect(within(nav).getAllByText('Sắp có')).toHaveLength(5);
    expect(within(nav).queryByRole('link', { name: /Cấu hình/ })).not.toBeInTheDocument();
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

  it('bác sĩ chỉ thấy mục Hàng đợi khám', () => {
    renderShell(
      { ...receptionist, roles: ['DOCTOR'], fullName: 'BS Trần Văn Nam' },
      '/doctor/queue',
    );
    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(within(nav).getAllByRole('link')).toHaveLength(1);
    expect(within(nav).getByRole('link', { name: 'Hàng đợi khám' })).toBeInTheDocument();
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
