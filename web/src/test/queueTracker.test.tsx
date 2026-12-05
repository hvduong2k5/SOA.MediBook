import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { QueueTrackerPage } from '@/pages/patient/QueueTrackerPage';

function renderQueueTracker() {
  tokenStore.setTokens({
    accessToken: 'mock-access:patient.demo@medibook.local',
    refreshToken: 'mock-refresh:patient.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/patient/queue',
        element: (
          <RouteGuard roles={['PATIENT']}>
            <QueueTrackerPage />
          </RouteGuard>
        ),
      },
      { path: '/patient/appointments', element: <div>Appointments</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/patient/queue'] },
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

describe('QueueTrackerPage (#60)', () => {
  it('displays only SELF ticket, server position, and timeline', async () => {
    renderQueueTracker();

    expect(await screen.findByText('A012', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText('#3')).toBeInTheDocument();
    expect(screen.getByText('20 phút')).toBeInTheDocument();
    expect(screen.queryByText('B099')).not.toBeInTheDocument();
  });

  it('shows "Đang cập nhật" when position is null and triggers Toast + Alert on SSE queue.ticket.called without redirecting', async () => {
    let status: 'WAITING' | 'CALLED' = 'WAITING';
    let position: number | null = 2;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const encoder = new TextEncoder();

    const makeTicket = () => ({
      queueTicketId: '80000000-0000-4000-8000-000000000001',
      patientId: '00000000-0000-4000-8000-000000000201',
      ticketCode: 'A012',
      ticketNumber: 12,
      roomName: 'Phòng 101 - Nội tổng quát',
      doctorName: 'BS. CKII Nguyễn Minh An',
      status,
      position,
      estimatedWaitMinutes: position ? position * 5 : null,
      checkedInAt: new Date().toISOString(),
    });

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/me`, () => {
        return HttpResponse.json({
          data: [makeTicket()],
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        });
      }),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/:id`, () => {
        return HttpResponse.json({ data: makeTicket() });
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

    renderQueueTracker();

    expect(await screen.findByText('#2', {}, { timeout: 3000 })).toBeInTheDocument();
    await waitFor(() => expect(streamController).not.toBeNull());

    // Server calls ticket -> position becomes null -> SSE triggers REST snapshot refetch
    status = 'CALLED';
    position = null;
    streamController!.enqueue(
      encoder.encode('event: queue.ticket.called\nid: call-1\ndata: {"queueTicketId":"q1"}\n\n'),
    );

    expect(await screen.findByText('Đã gọi số A012!')).toBeInTheDocument();
    expect(screen.getAllByText('Đang cập nhật').length).toBeGreaterThanOrEqual(1);
    // Still on queue tracker page (no auto-navigation)
    expect(screen.getByRole('heading', { name: 'Theo dõi số thứ tự' })).toBeInTheDocument();
  });

  it('shows OfflineBanner when SSE is offline/401', async () => {
    server.use(
      http.get(env.VITE_SSE_URL, () => {
        return HttpResponse.json(
          { status: 401, code: 'UNAUTHORIZED', detail: 'Expired' },
          { status: 401 },
        );
      }),
    );

    renderQueueTracker();

    expect(await screen.findByText('A012', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(
      await screen.findByText(/Mất kết nối realtime/),
    ).toBeInTheDocument();
  });
});
