import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { HttpResponse, http } from 'msw';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { env } from '@/lib/env';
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
        HttpResponse.json({ items: [], page: 1, pageSize: 100, total: 0 }),
      ),
    );

    renderBoard();

    expect(await screen.findByText('Không có phiếu chờ phân công')).toBeInTheDocument();
    expect(screen.getByText('Không có phiếu đã phân công')).toBeInTheDocument();
    expect(screen.getByText('Không có bệnh nhân đang khám')).toBeInTheDocument();
  });
});
