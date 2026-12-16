import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
      { path: '/doctor/queue', element: <h1>Hàng đợi được phân công</h1> },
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

describe('AdminUsersPage (#84 — F022 & Deferred F007/F008)', () => {
  it('hiển thị danh sách tài khoản IAM, nhãn Deferred F007/F008 và lọc theo từ khóa', async () => {
    const user = userEvent.setup();
    renderAdminUsersPage();

    expect(
      await screen.findByRole('heading', { name: 'Quản trị người dùng và phân quyền' }),
    ).toBeInTheDocument();
    expect(screen.getByText('AD02')).toBeInTheDocument();
    expect(screen.getByText(/tách biệt hoàn toàn với hồ sơ bệnh nhân\/bác sĩ/i)).toBeInTheDocument();

    const tableSection = screen.getByLabelText('Danh sách tài khoản IAM');
    expect(await within(tableSection).findByText('doctor01@clinic.vn')).toBeInTheDocument();
    expect(within(tableSection).getByText('patient01@clinic.vn')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Tìm kiếm'), 'frontdesk');
    await user.click(screen.getByRole('button', { name: 'Lọc' }));

    expect(await within(tableSection).findByText('frontdesk@clinic.vn')).toBeInTheDocument();
    expect(within(tableSection).queryByText('patient01@clinic.vn')).not.toBeInTheDocument();
  });

  it('bật/tắt trạng thái user và thu hồi phiên đăng nhập có confirm + ghi nhận audit log', async () => {
    const user = userEvent.setup();
    renderAdminUsersPage();

    const tableSection = await screen.findByLabelText('Danh sách tài khoản IAM');
    const doctorEmail = await within(tableSection).findByText('doctor01@clinic.vn');
    const doctorRow = doctorEmail.closest('tr')!;

    await user.click(within(doctorRow).getByRole('button', { name: 'Vô hiệu hóa' }));
    expect(await within(doctorRow).findByText('Đã vô hiệu hóa')).toBeInTheDocument();

    await user.click(within(doctorRow).getByRole('button', { name: 'Kích hoạt' }));
    expect(await within(doctorRow).findByText('Hoạt động')).toBeInTheDocument();

    await user.click(within(doctorRow).getByRole('button', { name: 'Chi tiết' }));
    // Tài khoản doctor01 đã liên kết hồ sơ BS. CKII Nguyễn Minh An (doctor.userId)
    // — select phải hiện sẵn hồ sơ hiện tại, không để trống "Chọn hồ sơ bác sĩ...".
    const linkedDoctorSelect = await screen.findByLabelText('Hồ sơ bác sĩ được phân công *');
    await waitFor(() =>
      expect(linkedDoctorSelect).toHaveValue('40000000-0000-4000-8000-000000000001'),
    );
    expect(await screen.findByText(/Đang phân công: BS\. CKII Nguyễn Minh An/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Phiên hoạt động' }));
    const detailDialog = screen.getByRole('dialog');
    expect(await within(detailDialog).findByText('SES-9001')).toBeInTheDocument();

    const revokeButtons = within(detailDialog).getAllByRole('button', {
      name: 'Thu hồi phiên đăng nhập',
    });
    await user.click(revokeButtons[0]!);

    const modal = await screen.findByRole('dialog');
    expect(within(modal).getByText('Xác nhận thu hồi phiên đăng nhập')).toBeInTheDocument();
    await user.click(within(modal).getByRole('button', { name: 'Xác nhận thu hồi' }));

    expect(await screen.findByText(/Đã thu hồi phiên SES-9001/)).toBeInTheDocument();

    const auditSection = screen.getByLabelText('Nhật ký kiểm toán IAM');
    await user.selectOptions(screen.getByLabelText('Hành động'), 'REVOKE_SESSION');
    expect(await within(auditSection).findByText(/Thu hồi phiên SES-9001/)).toBeInTheDocument();
  });

  it('đổi vai trò user qua modal (replaceUserRoles + replaceUserDataScopes)', async () => {
    const user = userEvent.setup();
    renderAdminUsersPage();

    const tableSection = await screen.findByLabelText('Danh sách tài khoản IAM');
    const patientEmail = await within(tableSection).findByText('patient01@clinic.vn');
    const patientRow = patientEmail.closest('tr')!;

    await user.click(within(patientRow).getByRole('button', { name: 'Chi tiết' }));
    const dialog = screen.getByRole('dialog');

    await user.selectOptions(within(dialog).getByLabelText('Vai trò (Role)'), 'DOCTOR');
    const doctorSelect = await within(dialog).findByLabelText('Hồ sơ bác sĩ được phân công *');
    const firstDoctorId = within(doctorSelect)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value)
      .find((v) => v !== '');
    expect(firstDoctorId).toBeTruthy();
    await user.selectOptions(doctorSelect, firstDoctorId!);

    await user.click(within(dialog).getByRole('button', { name: 'Lưu thay đổi' }));

    expect(await screen.findByText(/Đã cập nhật vai trò sang DOCTOR/)).toBeInTheDocument();

    const updatedRow = (
      await within(tableSection).findByText('patient01@clinic.vn')
    ).closest('tr')!;
    expect(await within(updatedRow).findByText('DOCTOR')).toBeInTheDocument();
    expect(await within(updatedRow).findByText('ASSIGNED')).toBeInTheDocument();
  });

  it('đổi riêng hồ sơ bác sĩ phân công (không đổi role) vẫn lưu được', async () => {
    const user = userEvent.setup();
    renderAdminUsersPage();

    const tableSection = await screen.findByLabelText('Danh sách tài khoản IAM');
    const doctorEmail = await within(tableSection).findByText('doctor01@clinic.vn');
    const doctorRow = doctorEmail.closest('tr')!;

    await user.click(within(doctorRow).getByRole('button', { name: 'Chi tiết' }));
    const dialog = screen.getByRole('dialog');
    const doctorSelect = await within(dialog).findByLabelText('Hồ sơ bác sĩ được phân công *');
    await waitFor(() =>
      expect(doctorSelect).toHaveValue('40000000-0000-4000-8000-000000000001'),
    );

    const saveButton = within(dialog).getByRole('button', { name: 'Lưu thay đổi' });
    expect(saveButton).toBeDisabled();

    const otherDoctorId = '40000000-0000-4000-8000-000000000002';
    await user.selectOptions(doctorSelect, otherDoctorId);
    expect(saveButton).toBeEnabled();

    await user.click(saveButton);
    expect(
      await screen.findByText(/Đã cập nhật phạm vi dữ liệu \(ASSIGNED\)/),
    ).toBeInTheDocument();
  });

  it('tạo tài khoản mới qua modal (createUser + cấp scope SELF)', async () => {
    const user = userEvent.setup();
    renderAdminUsersPage();

    await screen.findByLabelText('Danh sách tài khoản IAM');
    await user.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    const dialog = screen.getByRole('dialog');

    await user.type(within(dialog).getByLabelText('Tên đăng nhập *'), 'newclinicstaff');
    await user.type(within(dialog).getByLabelText(/Email/), 'newclinicstaff@clinic.vn');
    await user.type(within(dialog).getByLabelText('Mật khẩu khởi tạo *'), 'MediBookDemo123!');
    await user.type(within(dialog).getByLabelText('Họ bệnh nhân *'), 'Nguyễn');
    await user.type(within(dialog).getByLabelText('Tên bệnh nhân *'), 'Văn An');
    await user.click(within(dialog).getByRole('button', { name: 'Tạo tài khoản' }));

    expect(await screen.findByText(/Đã tạo tài khoản newclinicstaff@clinic\.vn/)).toBeInTheDocument();

    const tableSection = screen.getByLabelText('Danh sách tài khoản IAM');
    const createdRow = (
      await within(tableSection).findByText('newclinicstaff@clinic.vn')
    ).closest('tr')!;
    expect(within(createdRow).getByText('PATIENT')).toBeInTheDocument();
    expect(within(createdRow).getByText('SELF')).toBeInTheDocument();
  });

  it('admin đặt lại mật khẩu qua modal chi tiết (updateUser password)', async () => {
    const user = userEvent.setup();
    renderAdminUsersPage();

    const tableSection = await screen.findByLabelText('Danh sách tài khoản IAM');
    const doctorRow = (
      await within(tableSection).findByText('doctor01@clinic.vn')
    ).closest('tr')!;

    await user.click(within(doctorRow).getByRole('button', { name: 'Chi tiết' }));
    const dialog = screen.getByRole('dialog');

    await user.type(
      within(dialog).getByLabelText('Mật khẩu mới (đặt lại bởi Admin)'),
      'MediBookNew123!',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Đặt lại mật khẩu' }));

    expect(
      await within(dialog).findByText(/Đã đặt lại mật khẩu/),
    ).toBeInTheDocument();
  });

  it('lỗi tạo tài khoản hiện trong popup, popup không tự đóng khi lỗi chưa xử lý', async () => {
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/admin/users`, () =>
        HttpResponse.json(
          { code: 'DUPLICATE_EMAIL', detail: 'Email này đã được đăng ký.' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const user = userEvent.setup();
    renderAdminUsersPage();

    await screen.findByLabelText('Danh sách tài khoản IAM');
    await user.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Tên đăng nhập *'), 'dupstaff');
    await user.type(within(dialog).getByLabelText(/Email/), 'dupstaff@clinic.vn');
    await user.type(within(dialog).getByLabelText('Mật khẩu khởi tạo *'), 'MediBookDemo123!');
    await user.type(within(dialog).getByLabelText('Họ bệnh nhân *'), 'Nguyễn');
    await user.type(within(dialog).getByLabelText('Tên bệnh nhân *'), 'Văn An');
    await user.click(within(dialog).getByRole('button', { name: 'Tạo tài khoản' }));

    // Lỗi hiện trong popup và popup vẫn mở; đóng bằng X mới thoát
    expect(
      await within(dialog).findByText('Email này đã được đăng ký.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Đóng hộp thoại' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('chặn role không phải ADMIN truy cập /admin/users', async () => {
    renderAdminUsersPage('doctor.demo@medibook.local');

    expect(
      await screen.findByRole('heading', { name: 'Hàng đợi được phân công' }),
    ).toBeInTheDocument();
  });
});
