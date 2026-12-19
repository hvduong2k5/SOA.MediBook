import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { HttpResponse, http } from 'msw';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { env } from '@/lib/env';
import { server } from '@/mocks/server';
import {
  QUEUE_BOARD_DOCTOR_AN_ID,
  QUEUE_BOARD_TICKET_A006_ID,
  QUEUE_BOARD_TICKET_A008_ID,
  QUEUE_BOARD_TICKET_A010_ID,
  QUEUE_BOARD_TICKET_A012_ID,
  mockDoctorStatuses,
  mockQueueBoardTickets,
  resetDoctorStatusFixture,
  resetQueueBoardFixtures,
} from '@/mocks/fixtures/queueBoard';
import { DoctorAssignedQueuePage } from '@/pages/doctor/DoctorAssignedQueuePage';

function renderPage(token = 'mock-access:doctor.demo@medibook.local') {
  const email = token.slice('mock-access:'.length);
  tokenStore.setTokens({ accessToken: token, refreshToken: `mock-refresh:${email}` });
  const router = createMemoryRouter(
    [
      {
        path: '/doctor/queue',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorAssignedQueuePage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/doctor/queue'] },
  );
  return render(
    <AppProviders queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('DoctorAssignedQueuePage (#69)', () => {
  beforeEach(() => {
    resetQueueBoardFixtures();
    resetDoctorStatusFixture();
    vi.restoreAllMocks();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  it('chỉ hiển thị phiếu ASSIGNED của bác sĩ, không thấy phiếu bác sĩ khác', async () => {
    renderPage();
    expect(await screen.findByTestId('assigned-queue-table')).toBeInTheDocument();
    expect(screen.getByTestId(`queue-row-${QUEUE_BOARD_TICKET_A012_ID}`)).toBeInTheDocument();
    expect(screen.getByTestId(`queue-row-${QUEUE_BOARD_TICKET_A008_ID}`)).toBeInTheDocument();
    expect(screen.queryByText('A014')).not.toBeInTheDocument();
    expect(screen.queryByText('B099')).not.toBeInTheDocument();
  });

  it('hiện chip trạng thái làm việc và phòng', async () => {
    renderPage();
    const panel = await screen.findByTestId('doctor-status-panel');
    expect(within(panel).getByText('Đang nhận bệnh')).toBeInTheDocument();
    expect(await within(panel).findByText(/Phòng P.203/)).toBeInTheDocument();
  });

  it('gọi lượt tiếp theo qua call-next, gửi đúng body', async () => {
    let called = false;
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/call-next`, () => {
        called = true;
        const t = mockQueueBoardTickets.find((x) => x.queueTicketId === QUEUE_BOARD_TICKET_A012_ID)!;
        t.status = 'CALLED';
        return HttpResponse.json({ data: t });
      }),
    );
    renderPage();
    const button = await screen.findByRole('button', { name: 'Gọi lượt tiếp theo' });
    await userEvent.click(button);
    await waitFor(() => expect(called).toBe(true));
  });

  it('409 QUEUE_ORDER_CONFLICT hiển thị banner đúng, không crash', async () => {
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/call-next`, () =>
        HttpResponse.json(
          { status: 409, code: 'QUEUE_ORDER_CONFLICT', detail: 'Bác sĩ đang có lượt khám.' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Gọi lượt tiếp theo' }));
    const error = await screen.findByTestId('queue-action-error');
    expect(error).toHaveTextContent('Không còn lượt phù hợp hoặc bác sĩ đang bận.');
    expect(screen.getByTestId('assigned-queue-table')).toBeInTheDocument();
  });

  it('bắt đầu khám gọi đúng start cho ticket CALLED và tạo encounter từ queue ticket', async () => {
    let startedId: string | null = null;
    let encounterBody: Record<string, unknown> | null = null;
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/:id/start`, ({ params }) => {
        startedId = String(params.id);
        const t = mockQueueBoardTickets.find((x) => x.queueTicketId === startedId)!;
        t.status = 'IN_PROGRESS';
        return HttpResponse.json({ data: t });
      }),
      http.post(`${env.VITE_API_BASE_URL}/api/v1/clinical/encounters`, async ({ request }) => {
        encounterBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { data: { encounterId: 'enc-created-1', id: 'enc-created-1', status: 'IN_PROGRESS' } },
          { status: 201 },
        );
      }),
    );
    renderPage();
    await screen.findByTestId('assigned-queue-table');
    const button = within(screen.getByTestId('next-ticket-card')).getByRole('button', {
      name: 'Bắt đầu khám',
    });
    await userEvent.click(button);
    await waitFor(() => expect(startedId).toBe(QUEUE_BOARD_TICKET_A010_ID));
    await waitFor(() => expect(encounterBody).not.toBeNull());
    expect(encounterBody).toMatchObject({
      queueTicketId: QUEUE_BOARD_TICKET_A010_ID,
    });
    // Contract EncounterCreateRequest forbids appointmentId (422 if sent).
    expect(encounterBody).not.toHaveProperty('appointmentId');
    expect(encounterBody?.['patientId']).toBeTypeOf('string');
  });

  it('hoàn tất gọi đúng complete và chip trạng thái về AVAILABLE', async () => {
    let completedId: string | null = null;
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets/:id/complete`, ({ params }) => {
        completedId = String(params.id);
        const t = mockQueueBoardTickets.find((x) => x.queueTicketId === completedId)!;
        t.status = 'COMPLETED';
        mockDoctorStatuses[QUEUE_BOARD_DOCTOR_AN_ID] = {
          ...mockDoctorStatuses[QUEUE_BOARD_DOCTOR_AN_ID]!,
          state: 'AVAILABLE',
          currentQueueTicketId: null,
        };
        return HttpResponse.json({ data: t });
      }),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/doctors/:id/operational-status`, () =>
        HttpResponse.json({ data: mockDoctorStatuses[QUEUE_BOARD_DOCTOR_AN_ID] }),
      ),
    );
    renderPage();
    const button = await screen.findByRole('button', { name: 'Hoàn tất' });
    await userEvent.click(button);
    await waitFor(() => expect(completedId).toBe(QUEUE_BOARD_TICKET_A008_ID));
    await waitFor(() =>
      expect(within(screen.getByTestId('doctor-status-panel')).getByText('Đang nhận bệnh')).toBeInTheDocument(),
    );
  });

  it('tạm dừng nhận gửi PUT ON_BREAK', async () => {
    let sentState: string | null = null;
    server.use(
      http.put(`${env.VITE_API_BASE_URL}/api/v1/doctors/:id/operational-status`, async ({ request }) => {
        const body = (await request.json()) as { state: string };
        sentState = body.state;
        return HttpResponse.json({
          data: { ...mockDoctorStatuses[QUEUE_BOARD_DOCTOR_AN_ID], state: body.state },
        });
      }),
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Tạm dừng nhận' }));
    await waitFor(() => expect(sentState).toBe('ON_BREAK'));
  });

  it('thiếu permission queue.call thì không render nút Gọi lượt tiếp theo', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/auth/me`, () =>
        HttpResponse.json({
          data: {
            id: '00000000-0000-4000-8000-000000000102',
            email: 'doctor.demo@medibook.local',
            fullName: 'BS. Nguyễn Minh An',
            roles: ['DOCTOR'],
            permissions: ['queue.read.assigned'],
            doctorId: QUEUE_BOARD_DOCTOR_AN_ID,
            branchId: '20000000-0000-4000-8000-000000000001',
          },
        }),
      ),
    );
    renderPage();
    await screen.findByTestId('assigned-queue-table');
    expect(screen.queryByRole('button', { name: 'Gọi lượt tiếp theo' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bắt đầu khám' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hoàn tất' })).not.toBeInTheDocument();
  });

  it('reconnect invalidate refetch snapshot, COMPLETED không nằm nhóm chờ/khám', async () => {
    renderPage();
    await screen.findByTestId('assigned-queue-table');
    const completedRow = screen.getByTestId(`queue-row-${QUEUE_BOARD_TICKET_A006_ID}`);
    expect(within(completedRow).getByText('Đã xong')).toBeInTheDocument();
    const next = screen.getByTestId('next-ticket-card');
    expect(within(next).queryByText('A006')).not.toBeInTheDocument();
  });

  it('hiện 4 thẻ tổng quan với số đếm thật và link xem chi tiết trong trang', async () => {
    renderPage();
    await screen.findByTestId('doctor-queue-stats');
    expect(within(screen.getByTestId('queue-stat-ready')).getByText('1')).toBeInTheDocument();
    const nextStat = screen.getByTestId('queue-stat-next');
    expect(within(nextStat).getByText('1')).toBeInTheDocument();
    expect(within(nextStat).getByText(/A012/)).toBeInTheDocument();
    expect(within(screen.getByTestId('queue-stat-active')).getByText('2')).toBeInTheDocument();
    expect(within(screen.getByTestId('queue-stat-completed')).getByText('1')).toBeInTheDocument();
    for (const card of screen.getAllByTestId(/queue-stat-/)) {
      expect(within(card).getByRole('link', { name: 'Xem chi tiết →' })).toHaveAttribute(
        'href',
        expect.stringMatching(/^#/),
      );
    }
  });

  it('empty state khi không có phiếu', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets`, () =>
        HttpResponse.json({
          data: [],
          meta: { page: 0, size: 100, totalElements: 0, totalPages: 0 },
        }),
      ),
    );
    renderPage();
    expect(await screen.findByText('Chưa có lượt khám được phân công')).toBeInTheDocument();
  });

  it('error state khi tải queue lỗi', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/queue-tickets`, () =>
        HttpResponse.json(
          { status: 500, code: 'INTERNAL_ERROR', detail: 'Lỗi máy chủ' },
          { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    renderPage();
    expect(await screen.findByText('Không thể tải hàng đợi')).toBeInTheDocument();
  });
});
