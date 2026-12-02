import { describe, expect, it, vi } from 'vitest';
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
import { ReceptionCheckInPage } from '@/pages/reception/ReceptionCheckInPage';

function renderPage() {
  tokenStore.setTokens({
    accessToken: 'mock-access:reception.demo@medibook.local',
    refreshToken: 'mock-refresh:reception.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/checkin',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionCheckInPage />
          </RouteGuard>
        ),
      },
      { path: '/reception/queue', element: <div>Bảng điều phối</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/reception/checkin'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('ReceptionCheckInPage (#65) — tra cứu & xác minh', () => {
  it('tải lịch hẹn hôm nay trong cơ sở và không lộ lịch cơ sở khác', async () => {
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Check-in bệnh nhân có lịch' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('AP-00128')).toBeInTheDocument();
    expect(screen.getByText('AP-00131')).toBeInTheDocument();
    expect(screen.queryByText('AP-OTHER-BRANCH')).not.toBeInTheDocument();
    expect(screen.getByText('Kết quả lịch hẹn')).toBeInTheDocument();
  });

  it('lọc kết quả theo mã lịch khi bấm Tìm lịch', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('AP-00128');

    await user.type(
      screen.getByLabelText('Mã lịch / mã bệnh nhân / số điện thoại'),
      'AP-00131',
    );
    await user.click(screen.getByRole('button', { name: 'Tìm lịch' }));

    expect(await screen.findByText('AP-00131')).toBeInTheDocument();
    expect(screen.queryByText('AP-00128')).not.toBeInTheDocument();
  });

  it('báo trống khi không có lịch hẹn phù hợp', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('AP-00128');

    await user.type(
      screen.getByLabelText('Mã lịch / mã bệnh nhân / số điện thoại'),
      'ZZZ-999',
    );
    await user.click(screen.getByRole('button', { name: 'Tìm lịch' }));

    expect(
      await screen.findByText('Không tìm thấy lịch hẹn phù hợp'),
    ).toBeInTheDocument();
  });

  it('khóa panel xác minh khi chưa chọn lịch hẹn', async () => {
    renderPage();
    await screen.findByText('AP-00128');

    const panel = screen.getByRole('region', { name: 'Xác minh & check-in' });
    expect(
      within(panel).getByText('Chọn một lịch hẹn để xác minh và check-in'),
    ).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Xác nhận check-in' })).toBeDisabled();
  });

  it('chọn lịch hẹn hiển thị 3 tiêu chí xác minh và trạng thái sẵn sàng', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('AP-00128');

    await user.click(screen.getByRole('button', { name: 'AP-00128' }));

    const panel = screen.getByRole('region', { name: 'Xác minh & check-in' });
    expect(within(panel).getByText('Nguyễn Văn Demo')).toBeInTheDocument();
    expect(within(panel).getByText('Đúng bệnh nhân')).toBeInTheDocument();
    expect(within(panel).getByText('Đúng lịch hẹn')).toBeInTheDocument();
    expect(within(panel).getByText('Đúng cơ sở')).toBeInTheDocument();
    expect(within(panel).getByText('Sẵn sàng check-in')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Xác nhận check-in' })).toBeEnabled();
  });

  it('hiển thị lỗi tải danh sách lịch hẹn kèm nút thử lại', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/appointments`, () =>
        HttpResponse.json(
          { status: 500, code: 'INTERNAL_ERROR', detail: 'Lỗi máy chủ.' },
          { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );

    renderPage();

    expect(
      await screen.findByText('Không thể tải danh sách lịch hẹn'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
  });
});

const APPOINTMENT_ID = '70000000-0000-4000-8000-000000000128';

function makeTicket(overrides: Record<string, unknown> = {}) {
  return {
    queueTicketId: '80000000-0000-4000-8000-0000000000aa',
    appointmentId: APPOINTMENT_ID,
    patientId: '00000000-0000-4000-8000-000000000201',
    doctorId: '40000000-0000-4000-8000-000000000001',
    branchId: '20000000-0000-4000-8000-000000000001',
    source: 'APPOINTMENT',
    ticketCode: 'A100',
    ticketNumber: 100,
    priorityScore: 300,
    status: 'WAITING',
    position: 3,
    estimatedWaitMinutes: 30,
    checkedInAt: new Date().toISOString(),
    roomName: 'Phòng 101 - Tầng 1',
    ...overrides,
  };
}

describe('ReceptionCheckInPage (#65) — check-in & phiếu số thứ tự', () => {
  it('check-in một lần duy nhất, hiện phiếu số thứ tự và in phiếu', async () => {
    const user = userEvent.setup();
    let calls = 0;
    let body: Record<string, unknown> | null = null;
    let idempotencyKey: string | null = null;
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/check-ins`, async ({ request }) => {
        calls += 1;
        body = (await request.json()) as Record<string, unknown>;
        idempotencyKey = request.headers.get('idempotency-key');
        return HttpResponse.json(
          {
            data: {
              checkInId: 'a0000000-0000-4000-8000-0000000000c1',
              appointmentId: APPOINTMENT_ID,
              patientId: '00000000-0000-4000-8000-000000000201',
              checkedInAt: new Date().toISOString(),
              checkInMethod: 'RECEPTION',
              arrivalType: 'ON_TIME',
              queueTicket: makeTicket(),
            },
          },
          { status: 201 },
        );
      }),
    );

    renderPage();
    await screen.findByText('AP-00128');
    await user.click(screen.getByRole('button', { name: 'AP-00128' }));

    await user.dblClick(screen.getByRole('button', { name: 'Xác nhận check-in' }));

    expect(await screen.findByText(/Phiếu A100/)).toBeInTheDocument();
    expect(screen.getByText(/Vị trí 03/)).toBeInTheDocument();
    expect(screen.getByText('Phòng 101 - Tầng 1')).toBeInTheDocument();
    await waitFor(() => expect(calls).toBe(1));
    expect(body).toEqual({ appointmentId: APPOINTMENT_ID, checkInMethod: 'RECEPTION' });
    expect(idempotencyKey).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'In phiếu số thứ tự' }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it('check-in lại báo đã check-in và hiển thị phiếu cũ thay vì tạo mới', async () => {
    const user = userEvent.setup();

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/check-ins`, () =>
        HttpResponse.json(
          {
            status: 409,
            code: 'INVALID_STATE_TRANSITION',
            detail: 'Lịch hẹn đã được check-in.',
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/check-ins`, () =>
        HttpResponse.json({
          items: [
            {
              checkInId: 'a0000000-0000-4000-8000-0000000000c2',
              appointmentId: APPOINTMENT_ID,
              patientId: '00000000-0000-4000-8000-000000000201',
              checkedInAt: new Date().toISOString(),
              checkInMethod: 'RECEPTION',
              arrivalType: 'ON_TIME',
              queueTicket: makeTicket({ ticketCode: 'A012', ticketNumber: 12, status: 'WAITING' }),
            },
          ],
          page: 1,
          pageSize: 20,
          total: 1,
        }),
      ),
    );

    renderPage();
    await screen.findByText('AP-00128');
    await user.click(screen.getByRole('button', { name: 'AP-00128' }));
    await user.click(screen.getByRole('button', { name: 'Xác nhận check-in' }));

    expect(await screen.findByText(/đã được check-in trước đó/)).toBeInTheDocument();
    expect(screen.getByText(/Phiếu A012/)).toBeInTheDocument();
  });
});
