import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { ApiError } from '@/api/errors';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminSchedulesPage } from '@/pages/admin/AdminSchedulesPage';
import { ReceptionBookingPage } from '@/pages/reception/ReceptionBookingPage';

function renderRoute(path: string, element: React.ReactElement, email: string) {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      { path, element },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: [path] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('Schedule Affected Appointments (#191 / #120)', () => {
  it('Admin xem toàn bộ danh sách ảnh hưởng (GLOBAL) và đánh dấu đã xử lý (idempotent)', async () => {
    const user = userEvent.setup();
    renderRoute(
      '/admin/schedules',
      <RouteGuard roles={['ADMIN']}>
        <AdminSchedulesPage />
      </RouteGuard>,
      'admin.demo@medibook.local',
    );

    await user.click(await screen.findByRole('tab', { name: 'Nghỉ phép' }));
    await user.click(await screen.findByRole('button', { name: 'Xem danh sách ảnh hưởng' }));

    const affectedDialog = await screen.findByRole('dialog');
    const affectedSection = within(affectedDialog).getByLabelText(
      'Danh sách lịch hẹn bị ảnh hưởng',
    );
    expect(await within(affectedSection).findByText('CANCELLED')).toBeInTheDocument();
    expect(within(affectedSection).getByText('LEAVE_APPROVED')).toBeInTheDocument();

    // Đánh dấu đã xử lý dòng CS2-HN (dòng thứ 1 theo detectedAt,desc)
    const resolveButtons = within(affectedSection).getAllByRole('button', {
      name: 'Đánh dấu đã xử lý',
    });
    await user.click(resolveButtons[0]!);
    expect(
      await within(affectedSection).findByText(/Đã đánh dấu lịch hẹn bị ảnh hưởng là đã xử lý/),
    ).toBeInTheDocument();

    // Gọi lại resolve trên dòng đã xử lý phải idempotent (trả 200 với resolvedAt cũ)
    const first = await appointmentsApi.resolveAffectedAppointment(
      'aff00000-0000-4000-8000-000000000002',
    );
    const second = await appointmentsApi.resolveAffectedAppointment(
      'aff00000-0000-4000-8000-000000000002',
    );
    expect(second.data.resolvedAt).toBe(first.data.resolvedAt);
  });

  it('Receptionist chỉ xem scope BRANCH, ẩn nút resolve nếu thiếu quyền và tự resolve khi hủy lịch', async () => {
    const user = userEvent.setup();

    // Viewer chỉ có appointment.read.all, không có appointment.manage
    const view1 = renderRoute(
      '/reception/book',
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionBookingPage />
      </RouteGuard>,
      'reception.viewer@medibook.local',
    );
    const viewerSection = await screen.findByLabelText(
      'Lịch hẹn bị ảnh hưởng do đổi/hủy ca (Chi nhánh)',
    );
    expect(await within(viewerSection).findByText('CANCELLED')).toBeInTheDocument();
    expect(within(viewerSection).queryByText('LEAVE_APPROVED')).not.toBeInTheDocument();
    expect(
      within(viewerSection).queryByRole('button', { name: 'Đánh dấu đã xử lý' }),
    ).not.toBeInTheDocument();

    // Ép query branchId ngoài phạm vi phải trả 403
    await expect(
      appointmentsApi.listAffectedAppointments({
        branchId: '20000000-0000-4000-8000-000000000002',
      }),
    ).rejects.toBeInstanceOf(ApiError);

    view1.unmount();

    // Receptionist đầy đủ quyền hủy lịch -> tự động đánh dấu resolved
    renderRoute(
      '/reception/book',
      <RouteGuard roles={['RECEPTIONIST']}>
        <ReceptionBookingPage />
      </RouteGuard>,
      'reception.demo@medibook.local',
    );
    const section = await screen.findByLabelText(
      'Lịch hẹn bị ảnh hưởng do đổi/hủy ca (Chi nhánh)',
    );
    await user.click(await within(section).findByRole('button', { name: 'Hủy lịch' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận hủy lịch' }));
    expect(
      await within(section).findByText(/Đã hủy lịch hẹn và tự động đánh dấu dòng ảnh hưởng/),
    ).toBeInTheDocument();
  });
});
