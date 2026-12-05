import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { HttpResponse, http } from 'msw';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { env } from '@/lib/env';
import { resetQueueBoardFixtures } from '@/mocks/fixtures/queueBoard';
import { server } from '@/mocks/server';
import { ReceptionQueueBoardPage } from '@/pages/reception/ReceptionQueueBoardPage';

function renderBoard(accessToken = 'mock-access:reception.demo@medibook.local') {
  const email = accessToken.slice('mock-access:'.length);
  tokenStore.setTokens({ accessToken, refreshToken: `mock-refresh:${email}` });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/queue-board',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionQueueBoardPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/reception/queue-board'] },
  );

  return render(
    <AppProviders
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('ReceptionQueueBoardPage (#67)', () => {
  beforeEach(() => {
    resetQueueBoardFixtures();
  });
  it('hiển thị 3 lane đúng thứ tự server và chỉ dữ liệu branch', async () => {
    renderBoard();

    const waiting = await screen.findByRole('region', { name: 'Chờ phân công' });
    const assigned = screen.getByRole('region', { name: 'Đã phân công' });
    const inRoom = screen.getByRole('region', { name: 'Đang khám' });

    expect(await within(waiting).findByText('A012')).toBeInTheDocument();
    expect(within(waiting).queryByText('A014')).not.toBeInTheDocument();
    expect(await within(waiting).findByText('Trần Văn Nam')).toBeInTheDocument();

    const assignedCodes = await within(assigned).findAllByTestId('queue-board-ticket-code');
    expect(assignedCodes.map((node) => node.textContent)).toEqual(['A015', 'A014']);

    const roomCodes = await within(inRoom).findAllByTestId('queue-board-ticket-code');
    expect(roomCodes.map((node) => node.textContent)).toEqual(['A010', 'A008']);

    expect(screen.queryByText('B099')).not.toBeInTheDocument();
  });

  it('hiển thị metrics và trạng thái bác sĩ trong cơ sở', async () => {
    renderBoard();
    await screen.findByText('A012');

    expect(screen.getByTestId('metric-waiting')).toHaveTextContent('3');
    expect(screen.getByTestId('metric-in-progress')).toHaveTextContent('2');
    expect(screen.getByTestId('metric-completed')).toHaveTextContent('1');
    expect(await screen.findByTestId('metric-doctors-ready')).toHaveTextContent('1');

    const doctors = screen.getByRole('region', { name: 'Trạng thái bác sĩ' });
    expect(await within(doctors).findByText(/BS\. CKII Nguyễn Minh An/)).toBeInTheDocument();
    expect(within(doctors).getByText(/Trần Thu Hà/)).toBeInTheDocument();
    expect(within(doctors).getByText('Đang nhận bệnh')).toBeInTheDocument();
    expect(within(doctors).getByText('Đang khám')).toBeInTheDocument();
  });

  it('hiện empty state từng lane khi không có phiếu', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets`, () =>
        HttpResponse.json({
          data: [],
          meta: { page: 0, size: 100, totalElements: 0, totalPages: 0 },
        }),
      ),
    );

    renderBoard();

    expect(await screen.findByText('Không có phiếu chờ phân công')).toBeInTheDocument();
    expect(screen.getByText('Không có phiếu đã phân công')).toBeInTheDocument();
    expect(screen.getByText('Không có bệnh nhân đang khám')).toBeInTheDocument();
  });

  it('điều phối lượt chưa phân công sang bác sĩ và phòng đã chọn', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText('A012');

    await user.click(screen.getByRole('button', { name: 'Điều phối lượt A012' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Điều phối bệnh nhân • A012')).toBeInTheDocument();

    await user.selectOptions(
      within(dialog).getByLabelText(/Bác sĩ phụ trách/),
      '40000000-0000-4000-8000-000000000002',
    );
    await user.selectOptions(
      within(dialog).getByLabelText(/Phòng khám/),
      '50000000-0000-4000-8000-000000000002',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận điều phối' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const assigned = screen.getByRole('region', { name: 'Đã phân công' });
    expect(await within(assigned).findByText('A012')).toBeInTheDocument();
    const waiting = screen.getByRole('region', { name: 'Chờ phân công' });
    expect(within(waiting).queryByText('A012')).not.toBeInTheDocument();
  });

  it('chuyển phòng chặn submit khi thiếu lý do và gửi kèm lý do khi hợp lệ', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText('A014');

    await user.click(screen.getByRole('button', { name: 'Chuyển phòng lượt A014' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(
      within(dialog).getByLabelText(/Bác sĩ đích/),
      '40000000-0000-4000-8000-000000000001',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận chuyển' }));

    expect(await within(dialog).findByText('Vui lòng nhập lý do chuyển.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Lý do chuyển/), 'Bác sĩ phụ trách hết ca');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận chuyển' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const card = screen
      .getByRole('button', { name: /Xem chi tiết lượt A014/ })
      .closest('article') as HTMLElement;
    expect(await within(card).findByText(/Nguyễn Minh An/)).toBeInTheDocument();
  });

  it('đổi ưu tiên cập nhật badge thành Tuỳ chỉnh', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText('A014');

    await user.click(screen.getByRole('button', { name: /Xem chi tiết lượt A014/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Đổi ưu tiên' }));

    const scoreInput = await screen.findByLabelText(/Điểm ưu tiên/);
    await user.clear(scoreInput);
    await user.type(scoreInput, '450');
    await user.type(screen.getByLabelText(/Lý do đổi ưu tiên/), 'Bệnh nhân có chỉ định ưu tiên');
    await user.click(screen.getByRole('button', { name: 'Lưu ưu tiên' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const card = screen
      .getByRole('button', { name: /Xem chi tiết lượt A014/ })
      .closest('article') as HTMLElement;
    expect(await within(card).findByText('450 • Tuỳ chỉnh')).toBeInTheDocument();
  });

  it('hiện cảnh báo và giữ modal khi server trả 409 xung đột trạng thái', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/queue-tickets/:queueTicketId/transfer`,
        () =>
          HttpResponse.json(
            {
              status: 409,
              code: 'INVALID_STATE_TRANSITION',
              detail: 'Lượt khám vừa được bác sĩ tiếp nhận.',
            },
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
          ),
      ),
    );

    renderBoard();
    await screen.findByText('A014');

    await user.click(screen.getByRole('button', { name: 'Chuyển phòng lượt A014' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(
      within(dialog).getByLabelText(/Bác sĩ đích/),
      '40000000-0000-4000-8000-000000000001',
    );
    await user.type(within(dialog).getByLabelText(/Lý do chuyển/), 'Đổi bác sĩ');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận chuyển' }));

    expect(
      await within(dialog).findByText(/Lượt khám vừa được bác sĩ tiếp nhận/),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('ẩn nút thao tác khi tài khoản chỉ có quyền đọc', async () => {
    const user = userEvent.setup();
    renderBoard('mock-access:reception.viewer@medibook.local');
    await screen.findByText('A012');

    expect(
      screen.queryByRole('button', { name: 'Điều phối lượt A012' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Chuyển phòng lượt A014' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Xem chi tiết lượt A014/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Đổi ưu tiên' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Chuyển phòng' })).not.toBeInTheDocument();
  });
});
