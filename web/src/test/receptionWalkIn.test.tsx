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
import { ReceptionWalkInPage } from '@/pages/reception/ReceptionWalkInPage';
import { mockAppointments } from '@/mocks/fixtures/patientDashboard';

async function openConfirmAndConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Xác nhận thao tác' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Xác nhận tạo phiếu' }));
  return dialog;
}

function renderPage(initialEntry = '/reception/walk-in') {
  tokenStore.setTokens({
    accessToken: 'mock-access:reception.demo@medibook.local',
    refreshToken: 'mock-refresh:reception.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/walk-in',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionWalkInPage />
          </RouteGuard>
        ),
      },
      { path: '/reception/checkin', element: <div>Check-in có lịch</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: [initialEntry] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('ReceptionWalkInPage (#66)', () => {
  it('tải bệnh nhân thuộc cơ sở và hiển thị năng lực tiếp nhận hôm nay', async () => {
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Tiếp nhận bệnh nhân walk-in' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('PAT-000104')).toBeInTheDocument();
    expect(screen.queryByText('BN-2026-0099')).not.toBeInTheDocument();

    const availBox = screen.getByLabelText('Năng lực tiếp nhận');
    expect(availBox).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Xác nhận và kết quả' })).toBeInTheDocument();
    expect(await screen.findByTestId('walkin-stat-waiting')).toBeInTheDocument();
    expect(screen.getByTestId('walkin-stat-ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận thao tác' })).toBeInTheDocument();
  });

  it('tạo hồ sơ bệnh nhân walk-in mới không có userId và tự động chọn', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('PAT-000104');

    await user.click(screen.getByRole('button', { name: '+ Tạo hồ sơ tối thiểu' }));
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText(/Họ và tên/i), 'Lê Thị Walk-In');
    await user.type(within(dialog).getByLabelText(/Ngày sinh/i), '1995-04-12');
    await user.type(within(dialog).getByLabelText(/Số điện thoại/i), '0988777666');
    await user.click(within(dialog).getByRole('button', { name: 'Tạo hồ sơ' }));

    expect(await screen.findByText(/Đã tạo hồ sơ bệnh nhân walk-in/i)).toBeInTheDocument();
    expect(screen.getAllByText('Lê Thị Walk-In').length).toBeGreaterThan(0);
  });

  it('giữ hồ sơ vừa tạo được chọn dù danh sách đang lọc không chứa hồ sơ đó', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('PAT-000104');

    // Lọc danh sách còn đúng bệnh nhân cũ: lần refetch sau khi tạo sẽ không chứa hồ sơ mới.
    await user.type(screen.getByLabelText('Tìm kiếm bệnh nhân walk-in'), 'PAT-000104');
    await user.click(screen.getByRole('button', { name: 'Tìm kiếm' }));
    await waitFor(() => expect(screen.queryByText('PAT-000092')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: '+ Tạo hồ sơ tối thiểu' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Họ và tên/i), 'Lê Thị Walk-In');
    await user.type(within(dialog).getByLabelText(/Ngày sinh/i), '1995-04-12');
    await user.type(within(dialog).getByLabelText(/Số điện thoại/i), '0988777666');
    await user.click(within(dialog).getByRole('button', { name: 'Tạo hồ sơ' }));

    expect(await screen.findByText(/Đã tạo hồ sơ bệnh nhân walk-in/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const selectedPanel = screen.getByLabelText('Bệnh nhân đang chọn');
    expect(within(selectedPanel).getByText('Lê Thị Walk-In')).toBeInTheDocument();
  });

  it('tạo phiếu WALK_IN priority 100, không sinh Appointment và in phiếu', async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const initialAppointmentsCount = mockAppointments.length;

    renderPage();
    await screen.findByText('PAT-000104');

    await user.type(screen.getByLabelText(/Lý do tiếp nhận/i), 'Sốt cao, cần khám gấp');
    await openConfirmAndConfirm(user);

    const slip = await screen.findByLabelText('Phiếu số thứ tự walk-in');
    expect(within(slip).getByText('Nguồn: WALK_IN')).toBeInTheDocument();
    expect(within(slip).getByText('Ưu tiên: 100')).toBeInTheDocument();
    expect(within(slip).getByText('Không tạo Appointment')).toBeInTheDocument();

    expect(mockAppointments.length).toBe(initialAppointmentsCount);

    await user.click(within(slip).getByRole('button', { name: 'In phiếu walk-in' }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it('cảnh báo năng lực tiếp nhận khi hết slot nhưng không chặn cứng tạo phiếu WALK_IN', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, () =>
        HttpResponse.json({
          data: [
            {
              date: new Date().toISOString().slice(0, 10),
              branchId: '20000000-0000-4000-8000-000000000001',
              doctorId: '40000000-0000-4000-8000-000000000001',
              specialtyId: '30000000-0000-4000-8000-000000000001',
              slots: [
                {
                  slotId: 'slot-capacity-1',
                  roomId: null,
                  startsAt: `${new Date().toISOString().slice(0, 10)}T08:00:00+07:00`,
                  endsAt: `${new Date().toISOString().slice(0, 10)}T08:30:00+07:00`,
                  remainingCapacity: 1,
                },
              ],
            },
          ],
          meta: { page: 0, size: 50, totalElements: 1, totalPages: 1 },
        }),
      ),
    );

    renderPage();
    await screen.findByText('PAT-000104');

    expect(
      await screen.findByText(/Năng lực tiếp nhận cơ sở sắp đầy|Chính sách cho phép tiếp nhận WALK_IN/i),
    ).toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: 'Xác nhận thao tác' });
    expect(submitBtn).toBeEnabled();

    await openConfirmAndConfirm(user);
    expect(await screen.findByLabelText('Phiếu số thứ tự walk-in')).toBeInTheDocument();
  });

  it('chống double-submit và giữ nguyên Idempotency-Key khi gửi trùng', async () => {
    const user = userEvent.setup();
    const seenKeys: string[] = [];
    let resolveSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      resolveSlow = resolve;
    });

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/walk-ins`, async ({ request }) => {
        seenKeys.push(request.headers.get('idempotency-key') ?? '');
        await slowGate;
        return HttpResponse.json(
          {
            data: {
              walkInTicketId: 'wi-1',
              patientId: '30000000-0000-4000-8000-000000000001',
              branchId: '20000000-0000-4000-8000-000000000001',
              queueTicket: {
                queueTicketId: 'qt-wi-1',
                appointmentId: null,
                patientId: '30000000-0000-4000-8000-000000000001',
                source: 'WALK_IN',
                ticketCode: 'W901',
                ticketNumber: 901,
                priorityScore: 100,
                doctorName: 'BS. Nguyễn Minh An',
                roomName: 'Phòng 101',
                status: 'WAITING',
                position: 1,
                estimatedWaitMinutes: 10,
                checkedInAt: new Date().toISOString(),
              },
            },
            requestId: 'req-wi-1',
          },
          { status: 201 },
        );
      }),
    );

    renderPage();
    await screen.findByText('PAT-000104');

    await user.click(screen.getByRole('button', { name: 'Xác nhận thao tác' }));
    const dialog = await screen.findByRole('dialog');
    await user.dblClick(within(dialog).getByRole('button', { name: 'Xác nhận tạo phiếu' }));

    await waitFor(() => {
      expect(seenKeys).toHaveLength(1);
    });
    expect(seenKeys[0]).toBeTruthy();

    resolveSlow();
    expect(await screen.findByText('W901')).toBeInTheDocument();
  });

  it('hiển thị lỗi 422 khi không có bác sĩ phù hợp', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/walk-ins`, () =>
        HttpResponse.json(
          {
            status: 422,
            code: 'NO_ELIGIBLE_DOCTOR',
            detail: 'Không có bác sĩ đang làm việc phù hợp tại cơ sở hôm nay.',
          },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );

    renderPage();
    await screen.findByText('PAT-000104');

    const dialog = await openConfirmAndConfirm(user);
    expect(
      await within(dialog).findByText('Không có bác sĩ đang làm việc phù hợp tại cơ sở hôm nay.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByLabelText('Phiếu số thứ tự walk-in')).not.toBeInTheDocument();
  });
});
