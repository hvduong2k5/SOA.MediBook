import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminPoliciesPage } from '@/pages/admin/AdminPoliciesPage';

function renderAdminPoliciesPage(email = 'admin.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/admin/policies',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <AdminPoliciesPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
      { path: '/patient/dashboard', element: <h1>Dashboard bệnh nhân</h1> },
    ],
    { initialEntries: ['/admin/policies'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('AdminPoliciesPage (#87)', () => {
  it('hiển thị đúng giá trị seed BookingPolicy (30/30/1) và QueuePolicy (15, 300/200/100)', async () => {
    renderAdminPoliciesPage();

    expect(
      await screen.findByRole('heading', { name: 'Chính sách đặt lịch và hàng đợi' }),
    ).toBeInTheDocument();
    expect(screen.getByText('AD04')).toBeInTheDocument();

    expect(await screen.findByLabelText('Số ngày tối đa được đặt trước')).toHaveValue(30);
    expect(screen.getByLabelText('Thời lượng mỗi slot')).toHaveValue(30);
    expect(screen.getByLabelText('Sức chứa mỗi slot')).toHaveValue(1);

    expect(await screen.findByLabelText('Grace period')).toHaveValue(15);
    expect(screen.getByLabelText('Điểm ưu tiên đúng giờ')).toHaveValue(300);
    expect(screen.getByLabelText('Điểm ưu tiên đến trễ')).toHaveValue(200);
    expect(screen.getByLabelText('Điểm ưu tiên Walk-in')).toHaveValue(100);
  });

  it('cập nhật BookingPolicy với confirm modal và validate thứ tự điểm QueuePolicy', async () => {
    const user = userEvent.setup();
    renderAdminPoliciesPage();

    const capacityInput = await screen.findByLabelText('Sức chứa mỗi slot');
    await user.clear(capacityInput);
    await user.type(capacityInput, '2');
    await user.click(screen.getByRole('button', { name: 'Lưu chính sách' }));

    const modal = await screen.findByRole('dialog');
    await user.click(within(modal).getByRole('button', { name: 'Xác nhận lưu phiên bản mới' }));
    expect(
      await screen.findByText(/Đã lưu chính sách đặt lịch và hàng đợi \(phiên bản mới\)/),
    ).toBeInTheDocument();

    // Kiểm tra validate onTime > late > walkIn
    const lateInput = screen.getByLabelText('Điểm ưu tiên đến trễ');
    await user.clear(lateInput);
    await user.type(lateInput, '350');
    await user.click(screen.getByRole('button', { name: 'Lưu chính sách' }));
    const queueModal = await screen.findByRole('dialog');
    await user.click(
      within(queueModal).getByRole('button', { name: 'Xác nhận lưu phiên bản mới' }),
    );
    expect(
      await screen.findByText(/Phải thỏa điều kiện: Điểm đúng giờ > Điểm đến trễ > Điểm Walk-in/),
    ).toBeInTheDocument();

    // Sửa lại hợp lệ và lưu
    await user.clear(lateInput);
    await user.type(lateInput, '220');
    await user.click(screen.getByRole('button', { name: 'Lưu chính sách' }));
    const queueModal2 = await screen.findByRole('dialog');
    await user.click(
      within(queueModal2).getByRole('button', { name: 'Xác nhận lưu phiên bản mới' }),
    );
    expect(
      await screen.findByText(/Đã lưu chính sách đặt lịch và hàng đợi \(phiên bản mới\)/),
    ).toBeInTheDocument();
  });

  it('chặn role không phải ADMIN truy cập /admin/policies', async () => {
    renderAdminPoliciesPage('patient.demo@medibook.local');
    expect(
      await screen.findByRole('heading', { name: 'Dashboard bệnh nhân' }),
    ).toBeInTheDocument();
  });
});
