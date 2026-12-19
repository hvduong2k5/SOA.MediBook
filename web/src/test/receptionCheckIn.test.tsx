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
import { mockAppointments } from '@/mocks/fixtures/patientDashboard';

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

async function selectAppointmentAndVerify(
  user: ReturnType<typeof userEvent.setup>,
  code: string,
) {
  await user.click(screen.getByRole('button', { name: code }));
  await user.click(screen.getByLabelText(/Đã đối chiếu CCCD\/BHYT/));
  await user.click(screen.getByLabelText(/Đúng lịch hẹn và cơ sở khám/));
}

async function openCheckInConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Xác nhận thao tác' }));
  return screen.findByRole('dialog');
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

    const panel = screen.getByRole('region', { name: 'Xác nhận và kết quả' });
    expect(
      within(panel).getByText('Chọn một lịch hẹn để xác minh và check-in'),
    ).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Xác nhận thao tác' })).toBeDisabled();
  });

  it('chọn lịch hẹn hiển thị 3 tiêu chí xác minh và trạng thái sẵn sàng', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('AP-00128');

    await user.click(screen.getByRole('button', { name: 'AP-00128' }));

    const panel = screen.getByRole('region', { name: 'Xác nhận và kết quả' });
    expect(within(panel).getByText('Nguyễn Văn Demo')).toBeInTheDocument();
    expect(within(panel).getByText('Đúng bệnh nhân')).toBeInTheDocument();
    expect(within(panel).getByText('Đúng lịch hẹn')).toBeInTheDocument();
    expect(within(panel).getByText('Đúng cơ sở')).toBeInTheDocument();
    expect(within(panel).queryByText('Sẵn sàng check-in')).not.toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Xác nhận thao tác' })).toBeDisabled();

    await user.click(screen.getByLabelText(/Đã đối chiếu CCCD\/BHYT/));
    await user.click(screen.getByLabelText(/Đúng lịch hẹn và cơ sở khám/));
    expect(within(panel).getByText('Sẵn sàng check-in')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Xác nhận thao tác' })).toBeEnabled();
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
    await selectAppointmentAndVerify(user, 'AP-00128');

    const dialog = await openCheckInConfirm(user);
    await user.dblClick(within(dialog).getByRole('button', { name: 'Xác nhận check-in' }));

    expect(await screen.findByText(/Phiếu A100/)).toBeInTheDocument();
    expect(screen.getByText(/Vị trí 03/)).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Sau check-in')).getByText('Phòng 101 - Tầng 1'),
    ).toBeInTheDocument();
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
          data: [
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
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        }),
      ),
    );

    renderPage();
    await screen.findByText('AP-00128');
    await selectAppointmentAndVerify(user, 'AP-00128');
    const dialog = await openCheckInConfirm(user);
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận check-in' }));

    expect(await screen.findByText(/đã được check-in trước đó/)).toBeInTheDocument();
    expect(screen.getByText(/Phiếu A012/)).toBeInTheDocument();
  });
});

describe('ReceptionCheckInPage (#65) — grace, trễ & không đến', () => {
  it('chặn check-in khi quá 15 phút và đề xuất tiếp nhận walk-in', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('AP-PAST');

    await user.click(screen.getByRole('button', { name: 'AP-PAST' }));

    const panel = screen.getByRole('region', { name: 'Xác nhận và kết quả' });
    expect(within(panel).getByText(/quá 15 phút/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Xác nhận thao tác' })).toBeDisabled();
    expect(within(panel).getByRole('link', { name: 'Tiếp nhận walk-in' })).toHaveAttribute(
      'href',
      '/reception/walk-in',
    );
  });

  it('cảnh báo đến trễ trong grace nhưng vẫn cho check-in', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('AP-LATE');

    await user.click(screen.getByRole('button', { name: 'AP-LATE' }));

    const panel = screen.getByRole('region', { name: 'Xác nhận và kết quả' });
    expect(within(panel).getByText('Bệnh nhân đến trễ')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Xác nhận thao tác' })).toBeDisabled();

    await user.click(screen.getByLabelText(/Đã đối chiếu CCCD\/BHYT/));
    await user.click(screen.getByLabelText(/Đúng lịch hẹn và cơ sở khám/));
    expect(within(panel).getByRole('button', { name: 'Xác nhận thao tác' })).toBeEnabled();
  });

  it('lỗi 422 GRACE_PERIOD_EXCEEDED hiện trong popup, giữ popup mở và hướng dẫn walk-in ở panel sau khi đóng', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/check-ins`, () =>
        HttpResponse.json(
          {
            status: 422,
            code: 'GRACE_PERIOD_EXCEEDED',
            detail: 'Bệnh nhân đến quá grace period.',
          },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );

    renderPage();
    await screen.findByText('AP-00128');
    await selectAppointmentAndVerify(user, 'AP-00128');
    const dialog = await openCheckInConfirm(user);
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận check-in' }));

    expect(await within(dialog).findByText(/quá 15 phút/)).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(/Phiếu /)).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    expect(screen.getByRole('link', { name: 'Tiếp nhận walk-in' })).toBeInTheDocument();
  });

  it('đánh dấu đến trễ bắt buộc nhập lý do và gửi đúng payload', async () => {
    const user = userEvent.setup();
    let lateBody: Record<string, unknown> | null = null;

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/check-ins`, () =>
        HttpResponse.json(
          {
            data: {
              checkInId: 'a0000000-0000-4000-8000-0000000000c3',
              appointmentId: APPOINTMENT_ID,
              patientId: '00000000-0000-4000-8000-000000000201',
              checkedInAt: new Date().toISOString(),
              checkInMethod: 'RECEPTION',
              arrivalType: 'LATE_WITHIN_GRACE',
              queueTicket: makeTicket(),
            },
          },
          { status: 201 },
        ),
      ),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/queue-tickets/:queueTicketId/mark-late`,
        async ({ request }) => {
          lateBody = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({
            data: makeTicket({ status: 'LATE', priorityScore: 200 }),
            requestId: 'mock-req-late',
          });
        },
      ),
    );

    renderPage();
    await screen.findByText('AP-00128');
    await selectAppointmentAndVerify(user, 'AP-00128');
    const checkInDialog = await openCheckInConfirm(user);
    await user.click(
      within(checkInDialog).getByRole('button', { name: 'Xác nhận check-in' }),
    );
    await screen.findByText(/Phiếu A100/);

    await user.click(screen.getByRole('button', { name: 'Đánh dấu đến trễ' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));
    expect(await within(dialog).findByText('Vui lòng nhập lý do.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Lý do'), 'Kẹt xe');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));

    await waitFor(() => expect(lateBody).toEqual({ reason: 'Kẹt xe' }));
    expect(await screen.findByText(/Phiếu A100 · LATE/)).toBeInTheDocument();
  });

  it('chỉ bật đánh dấu không đến sau grace và hiện phiếu đã check-in trước đó', async () => {
    const user = userEvent.setup();
    let noShowBody: Record<string, unknown> | null = null;
    const pastAppointment = mockAppointments.find((item) => item.appointmentCode === 'AP-PAST')!;

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/appointments`, () =>
        HttpResponse.json({
          data: [
            {
              appointmentId: pastAppointment.id,
              appointmentCode: pastAppointment.appointmentCode,
              patientId: pastAppointment.patientId,
              patientName: pastAppointment.patientName,
              doctorId: pastAppointment.doctorId,
              doctorName: pastAppointment.doctorName,
              specialtyName: pastAppointment.specialtyName,
              branchId: pastAppointment.branchId,
              branchName: pastAppointment.branchName,
              roomName: pastAppointment.roomName,
              slotId:
                pastAppointment.slotId ??
                `slot-${pastAppointment.doctorId}-${pastAppointment.scheduledDate}-0000`,
              source: pastAppointment.source ?? 'ONLINE',
              status: 'CHECKED_IN',
              scheduledAt: `${pastAppointment.scheduledDate}T${pastAppointment.startTime}:00+07:00`,
              endTime: pastAppointment.endTime,
              queueTicketId: '80000000-0000-4000-8000-0000000000bb',
            },
          ],
          meta: { page: 0, size: 50, totalElements: 1, totalPages: 1 },
        }),
      ),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/:queueTicketId`, () =>
        HttpResponse.json({
          data: makeTicket({
            queueTicketId: '80000000-0000-4000-8000-0000000000bb',
            ticketCode: 'C050',
            ticketNumber: 50,
            position: 2,
          }),
          requestId: 'mock-req-queue-old',
        }),
      ),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/queue-tickets/:queueTicketId/mark-no-show`,
        async ({ request }) => {
          noShowBody = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({
            data: makeTicket({
              queueTicketId: '80000000-0000-4000-8000-0000000000bb',
              ticketCode: 'C050',
              ticketNumber: 50,
              status: 'NO_SHOW',
              position: null,
            }),
            requestId: 'mock-req-no-show',
          });
        },
      ),
    );

    renderPage();
    await screen.findByText('AP-PAST');
    await user.click(screen.getByRole('button', { name: 'AP-PAST' }));

    expect(await screen.findByText(/Phiếu C050/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đánh dấu đến trễ' })).not.toBeInTheDocument();

    const noShowButton = screen.getByRole('button', { name: 'No-show' });
    expect(noShowButton).toBeEnabled();
    await user.click(noShowButton);

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Lý do'), 'Không đến');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận' }));

    await waitFor(() => expect(noShowBody).toEqual({ reason: 'Không đến' }));
    expect(await screen.findByText(/Phiếu C050 · NO_SHOW/)).toBeInTheDocument();
  });
});
