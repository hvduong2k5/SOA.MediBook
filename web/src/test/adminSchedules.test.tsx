import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { addDaysIso, ictToday } from '@/lib/clinicTime';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminSchedulesPage } from '@/pages/admin/AdminSchedulesPage';

function renderAdminSchedulesPage(email = 'admin.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/admin/schedules',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <AdminSchedulesPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
      { path: '/doctor/queue', element: <h1>Hàng đợi được phân công</h1> },
    ],
    { initialEntries: ['/admin/schedules'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('AdminSchedulesPage (#86)', () => {
  it('hiển thị lịch nguồn, tạo nháp + publish và hiển thị cảnh báo xung đột không tự hủy appointment', async () => {
    const user = userEvent.setup();
    renderAdminSchedulesPage();

    expect(
      await screen.findByRole('heading', { name: 'Lịch nguồn, nghỉ và ngày lễ' }),
    ).toBeInTheDocument();
    expect(screen.getByText('AD03')).toBeInTheDocument();
    expect(await screen.findByLabelText('Lưới ca khám theo tuần')).toBeInTheDocument();

    // Icon bút trên ô ca mở popup Biểu mẫu ca / lịch
    const editButtons = await screen.findAllByRole('button', { name: /Chỉnh sửa ca/ });
    expect(editButtons.length).toBeGreaterThan(0);

    // Ô lịch đã hủy không có nút bút chỉnh sửa
    const cancelledBadges = screen.queryAllByText('CANCELLED');
    if (cancelledBadges.length > 0) {
      const wrap = cancelledBadges[0]!.closest('.schedule-cell-wrap');
      if (wrap) {
        expect(
          within(wrap as HTMLElement).queryByRole('button', { name: /Chỉnh sửa ca/ }),
        ).not.toBeInTheDocument();
      }
    }
    await user.click(editButtons[0]!);
    const editDialog = await screen.findByRole('dialog');
    expect(within(editDialog).getByLabelText('startsAt')).toBeInTheDocument();
    await user.click(within(editDialog).getByRole('button', { name: 'Đóng hộp thoại' }));

    // Nút Thêm ca khám mở popup tạo lịch mới
    await user.click(screen.getByRole('button', { name: '+ Thêm ca khám' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Ngày hiệu lực'), {
      target: { value: addDaysIso(ictToday(), 28) },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(
      await screen.findByText(/Đã tạo và Publish lịch bác sĩ \(phát sự kiện DoctorScheduleChanged/),
    ).toBeInTheDocument();

    // Danh sách appointment bị ảnh hưởng nằm trong tab Nghỉ phép
    await user.click(screen.getByRole('tab', { name: 'Nghỉ phép' }));
    await user.click(screen.getByRole('button', { name: 'Xem danh sách ảnh hưởng' }));
    expect(await screen.findByText('Slot / lịch hẹn cần rà soát')).toBeInTheDocument();
  });

  it('lỗi quyết định nghỉ hiện trong popup, popup không tự đóng khi chưa xử lý xong', async () => {
    const user = userEvent.setup();
    renderAdminSchedulesPage();

    await user.click(await screen.findByRole('tab', { name: 'Nghỉ phép' }));
    const approveButtons = await screen.findAllByRole('button', { name: 'Duyệt' });
    await user.click(approveButtons[0]!);
    const modal = await screen.findByRole('dialog');

    const reasonInput = within(modal).getByLabelText('Lý do quyết định');
    await user.clear(reasonInput);
    await user.click(within(modal).getByRole('button', { name: 'Xác nhận quyết định' }));

    // Lỗi hiện ngay trong popup và popup vẫn mở để sửa/đóng bằng X
    expect(
      await within(modal).findByText('Vui lòng nhập lý do phê duyệt / từ chối.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(within(modal).getByRole('button', { name: 'Đóng hộp thoại' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('tạo ca làm việc mới, duyệt đơn nghỉ phép với lý do và CRUD ngày lễ', async () => {
    const user = userEvent.setup();
    renderAdminSchedulesPage();

    // Tab Ca làm việc: nút Thêm ca làm việc mở popup tạo ca
    await user.click(await screen.findByRole('tab', { name: 'Ca làm việc' }));
    await user.click(screen.getByRole('button', { name: '+ Thêm ca làm việc' }));
    const shiftDialog = await screen.findByRole('dialog');
    await user.type(within(shiftDialog).getByLabelText('Mã ca'), 'SHIFT_NIGHT');
    await user.type(within(shiftDialog).getByLabelText('Tên ca'), 'Ca đêm');
    await user.click(within(shiftDialog).getByRole('button', { name: '+ Thêm ca làm việc' }));
    expect(await screen.findByText('Ca đêm')).toBeInTheDocument();

    // Tab Nghỉ phép
    await user.click(screen.getByRole('tab', { name: 'Nghỉ phép' }));
    const approveButtons = await screen.findAllByRole('button', { name: 'Duyệt' });
    await user.click(approveButtons[0]!);
    const modal = await screen.findByRole('dialog');
    await user.click(within(modal).getByRole('button', { name: 'Xác nhận quyết định' }));
    expect(await screen.findByText(/Đã xử lý đơn nghỉ phép/)).toBeInTheDocument();

    // Tab Ngày lễ
    await user.click(screen.getByRole('tab', { name: 'Ngày lễ' }));
    await user.type(screen.getByLabelText('Tên ngày lễ'), 'Quốc khánh 2/9');
    await user.click(screen.getByRole('button', { name: '+ Thêm ngày lễ' }));
    expect(await screen.findByText('Quốc khánh 2/9')).toBeInTheDocument();
  });


  it('chặn role không phải ADMIN truy cập /admin/schedules', async () => {
    renderAdminSchedulesPage('doctor.demo@medibook.local');
    expect(
      await screen.findByRole('heading', { name: 'Hàng đợi được phân công' }),
    ).toBeInTheDocument();
  });
});
