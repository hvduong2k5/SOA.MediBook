import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AppointmentsPage } from '@/pages/patient/AppointmentsPage';

function renderAppointments(email = 'patient.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/patient/appointments',
        element: (
          <RouteGuard roles={['PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN']}>
            <AppointmentsPage />
          </RouteGuard>
        ),
      },
      { path: '/patient/book', element: <div>Book Page</div> },
      { path: '/login', element: <div>Login Page</div> },
    ],
    { initialEntries: ['/patient/appointments'] },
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

describe('AppointmentsPage (#59)', () => {
  it('loads only SELF appointments for patient, opens detail Drawer with NO_SHOW/EXPIRED history', async () => {
    const user = userEvent.setup();
    renderAppointments();

    expect(
      (await screen.findAllByText(/BS\. CKII Nguyễn Minh An/, {}, { timeout: 3000 })).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/ThS\. BS Trần Thu Hà/).length).toBeGreaterThanOrEqual(1);
    // Other patient's appointment (Cơ sở 2) must NOT be visible
    expect(screen.queryByText(/Cơ sở 2 — Cầu Giấy/)).not.toBeInTheDocument();

    // Open detail drawer on NO_SHOW appointment (2nd row)
    const detailBtns = screen.getAllByRole('button', { name: 'Chi tiết' });
    await user.click(detailBtns[1]!);

    expect(await screen.findByText('Chi tiết lịch hẹn')).toBeInTheDocument();
    expect(await screen.findByText(/EXPIRED → NO_SHOW/)).toBeInTheDocument();
    expect(screen.getByText(/Quá giờ check-in quy định/)).toBeInTheDocument();
  });

  it('reschedules an appointment and handles 409 SLOT_ALREADY_BOOKED', async () => {
    const user = userEvent.setup();
    renderAppointments();

    const rescheduleBtns = await screen.findAllByRole(
      'button',
      { name: 'Đổi lịch' },
      { timeout: 3000 },
    );
    await user.click(rescheduleBtns[0]!);

    const slotRadio = await screen.findByRole('radio', { name: /08:30 – 09:00/ });
    await user.click(slotRadio);

    // First test 409 conflict
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/appointments/:id/reschedule`, () => {
        return HttpResponse.json(
          { status: 409, code: 'SLOT_ALREADY_BOOKED', detail: 'Slot taken' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Xác nhận đổi lịch' }));
    expect(
      await screen.findByText('Khung giờ mới đã có người đặt. Vui lòng chọn khung giờ khác.'),
    ).toBeInTheDocument();

    // Reset handler and succeed
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Xác nhận đổi lịch' }));
    expect(await screen.findByText('Đổi lịch hẹn thành công.')).toBeInTheDocument();
  });

  it('requires reason on cancel and maps 422 CANCEL_DEADLINE_PASSED', async () => {
    const user = userEvent.setup();
    renderAppointments();

    const cancelBtns = await screen.findAllByRole('button', { name: 'Hủy' }, { timeout: 3000 });
    await user.click(cancelBtns[0]!);

    // Missing reason -> validation message
    await user.click(screen.getByRole('button', { name: 'Xác nhận hủy lịch' }));
    expect(await screen.findByText('Vui lòng nhập lý do hủy lịch.')).toBeInTheDocument();

    // Policy deadline 422
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/appointments/:id/cancel`, () => {
        return HttpResponse.json(
          { status: 422, code: 'CANCEL_DEADLINE_PASSED', detail: 'Too late' },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );

    await user.type(screen.getByLabelText(/Lý do hủy lịch/), 'Bận việc đột xuất');
    await user.click(screen.getByRole('button', { name: 'Xác nhận hủy lịch' }));
    expect(
      await screen.findByText(
        'Đã quá thời hạn cho phép hủy lịch trực tuyến. Vui lòng liên hệ quầy tiếp nhận.',
      ),
    ).toBeInTheDocument();

    // Reset and succeed
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Xác nhận hủy lịch' }));
    await waitFor(() => {
      expect(screen.getByText('Đã hủy lịch hẹn.')).toBeInTheDocument();
    });
  });

  it('receptionist confirms a PENDING appointment from the detail drawer', async () => {
    const user = userEvent.setup();
    renderAppointments('reception.demo@medibook.local');

    await waitFor(
      () => {
        expect(
          screen.getAllByText('Chờ xác nhận').some((el) => el.tagName !== 'OPTION'),
        ).toBe(true);
      },
      { timeout: 8000 },
    );
    const pendingBadge = screen
      .getAllByText('Chờ xác nhận')
      .find((el) => el.tagName !== 'OPTION')!;
    const row = pendingBadge.closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Chi tiết' }));

    await user.click(
      await screen.findByRole('button', { name: 'Xác nhận lịch' }, { timeout: 8000 }),
    );
    expect(await screen.findByText('Đã xác nhận lịch hẹn.')).toBeInTheDocument();
  });
});
