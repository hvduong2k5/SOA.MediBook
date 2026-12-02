import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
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
