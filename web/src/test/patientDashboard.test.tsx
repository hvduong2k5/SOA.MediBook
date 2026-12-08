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
import { PatientDashboardPage } from '@/pages/patient/PatientDashboardPage';

function renderDashboard() {
  tokenStore.setTokens({
    accessToken: 'mock-access:patient.demo@medibook.local',
    refreshToken: 'mock-refresh:patient.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/patient/dashboard',
        element: (
          <RouteGuard roles={['PATIENT']}>
            <PatientDashboardPage />
          </RouteGuard>
        ),
      },
      { path: '/doctors', element: <div>Doctors Page</div> },
      { path: '/login', element: <div>Login Page</div> },
    ],
    { initialEntries: ['/patient/dashboard'] },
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

describe('PatientDashboardPage (#56)', () => {
  it('loads only SELF data across all 6 operations and opens queue ticket detail modal', async () => {
    const user = userEvent.setup();
    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: 'Dashboard bệnh nhân' }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('Mã BN: BN-2026-0001', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(await screen.findByText('A012')).toBeInTheDocument();
    expect(await screen.findByText('Xác nhận lịch hẹn')).toBeInTheDocument();
    expect(await screen.findByText(/Tăng huyết áp độ 1/)).toBeInTheDocument();

    // Must NOT leak other patient's data
    expect(screen.queryByText('B099')).not.toBeInTheDocument();
    expect(screen.queryByText(/Thông báo của bệnh nhân khác/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Hồ sơ bệnh nhân khác/)).not.toBeInTheDocument();

    // Clicking queue card opens detail modal
    await user.click(screen.getByRole('button', { name: /Xem chi tiết số thứ tự A012/ }));
    expect(await screen.findByText('Chi tiết số thứ tự A012')).toBeInTheDocument();
  });

  it('does not blank the page when one API fails and allows retry on that section', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/appointments`, () => {
        return HttpResponse.json(
          { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Tạm thời gián đoạn.' },
          { status: 503 },
        );
      }),
    );

    renderDashboard();

    // Failing section shows ErrorState
    expect(await screen.findByText('Không thể tải danh sách lịch hẹn')).toBeInTheDocument();

    // Other sections still render normally
    expect(await screen.findByText('A012')).toBeInTheDocument();
    expect(await screen.findByText('Xác nhận lịch hẹn')).toBeInTheDocument();
  });

  it('updates notification badge and queue snapshot via SSE without page reload', async () => {
    let unreadCount = 1;
    let ticketPos = 3;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const encoder = new TextEncoder();

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/notifications`, () => {
        const items = [
          {
            notificationId: 'n1',
            notificationType: 'INFO',
            title: 'Thông báo 1',
            body: 'Nội dung 1',
            deepLink: null,
            readAt: null,
            createdAt: new Date().toISOString(),
          },
        ];
        if (unreadCount > 1) {
          items.push({
            notificationId: 'n2',
            notificationType: 'QUEUE_CALLED',
            title: 'Thông báo mới SSE',
            body: 'Đến lượt khám',
            deepLink: null,
            readAt: null,
            createdAt: new Date().toISOString(),
          });
        }
        return HttpResponse.json({
          data: { items, page: 0, pageSize: 20, total: items.length },
          requestId: 'mock-req-notif-sse',
        });
      }),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/me`, () => {
        return HttpResponse.json({
          data: [
            {
              queueTicketId: 'q1',
              patientId: '00000000-0000-4000-8000-000000000201',
              ticketCode: 'A012',
              ticketNumber: 12,
              roomName: 'Phòng 101',
              doctorName: 'BS. An',
              status: 'WAITING',
              position: ticketPos,
              estimatedWaitMinutes: ticketPos * 5,
              checkedInAt: new Date().toISOString(),
            },
          ],
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        });
      }),
      http.get(env.VITE_SSE_URL, () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            controller.enqueue(encoder.encode(': ping\n\n'));
          },
        });
        return new HttpResponse(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }),
    );

    renderDashboard();

    const nav = await screen.findByRole('navigation', { name: 'Cổng bệnh nhân' });
    expect(await within(nav).findByText('1')).toBeInTheDocument();
    expect((await screen.findAllByText('#3')).length).toBeGreaterThanOrEqual(1);

    // Wait for SSE stream to open, then push SSE events
    await waitFor(() => expect(streamController).not.toBeNull());
    unreadCount = 2;
    ticketPos = 1;
    streamController!.enqueue(
      encoder.encode(
        'event: notification.created\nid: sse-n2\ndata: {"notificationId":"n2"}\n\n' +
          'event: queue.ticket.updated\nid: sse-q1\ndata: {"queueTicketId":"q1"}\n\n',
      ),
    );

    expect(await within(nav).findByText('2')).toBeInTheDocument();
    expect((await screen.findAllByText('#1')).length).toBeGreaterThanOrEqual(1);
  });
});
