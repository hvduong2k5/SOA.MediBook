import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { AuthProvider } from '@/features/auth/AuthContext';
import { parseSseChunk } from '@/features/realtime/sseParser';
import { useRealtimeConnection } from '@/features/realtime/useRealtimeConnection';
import type { SnapshotTopic } from '@/features/realtime/sseTypes';
import { EVENT_TOPIC_MAP } from '@/features/realtime/sseTypes';
import { RealtimeConnectionBadge } from '@/components';

function createSseResponse(chunks: string[], keepOpen = false) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (!keepOpen) {
        controller.close();
      }
    },
  });

  return new HttpResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}

function RealtimeHarness({
  onSnapshotInvalidated,
  backoffBaseMs = 20,
}: {
  onSnapshotInvalidated?: (topics: SnapshotTopic[]) => void;
  backoffBaseMs?: number;
}) {
  const { status, lastSyncAt } = useRealtimeConnection({
    onSnapshotInvalidated,
    backoffBaseMs,
  });

  return (
    <div>
      <RealtimeConnectionBadge status={status} lastSyncAt={lastSyncAt} />
      <span data-testid="rt-status">{status}</span>
    </div>
  );
}

function renderWithAuth(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>{ui}</AuthProvider>
    </QueryClientProvider>,
  );
}

describe('parseSseChunk', () => {
  it('reconstructs frames split across chunks and skips heartbeat comments', () => {
    const first = parseSseChunk('', ': ping\n\nevent: queue.ticket.');
    expect(first.frames).toEqual([]);

    const second = parseSseChunk(
      first.leftover,
      'updated\nid: evt-1\nretry: 3000\ndata: {"ticketId":"t1"}\n\n',
    );
    expect(second.leftover).toBe('');
    expect(second.frames).toEqual([
      {
        event: 'queue.ticket.updated',
        id: 'evt-1',
        retry: 3000,
        data: '{"ticketId":"t1"}',
      },
    ]);
  });

  it('normalizes CRLF line endings', () => {
    const res = parseSseChunk('', 'event: notification.created\r\ndata: {"id":"n1"}\r\n\r\n');
    expect(res.frames).toEqual([
      {
        event: 'notification.created',
        data: '{"id":"n1"}',
        id: undefined,
        retry: undefined,
      },
    ]);
  });
});

describe('EVENT_TOPIC_MAP', () => {
  it('ánh xạ sự kiện trạng thái bác sĩ sang hàng đợi để board tải lại', () => {
    expect(EVENT_TOPIC_MAP['doctor.status.updated']).toEqual(['queue-tickets']);
    expect(EVENT_TOPIC_MAP['queue.board.updated']).toEqual(['queue-tickets']);
    expect(EVENT_TOPIC_MAP['medical-record.published']).toEqual(['encounters']);
  });
});

describe('useRealtimeConnection & RealtimeConnectionBadge', () => {
  it('connects with Authorization header (not in URL), dedupes eventId, and ignores malformed/unknown frames', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    let capturedAuthHeader: string | null = null;
    let capturedUrl = '';

    server.use(
      http.get(env.VITE_SSE_URL, ({ request }) => {
        capturedAuthHeader = request.headers.get('authorization');
        capturedUrl = request.url;
        return createSseResponse(
          [
            ': ping\n\n',
            'event: appointment.updated\nid: dup-1\ndata: {"appointmentId":"a1"}\n\n',
            'event: appointment.updated\nid: dup-1\ndata: {"appointmentId":"a1"}\n\n',
            'event: queue.ticket.updated\nid: bad-json\ndata: {not-valid-json\n\n',
            'event: unknown.future.event\nid: unk-1\ndata: {"secretPhi":"Nguyen Van A"}\n\n',
          ],
          true,
        );
      }),
    );

    const onInvalidated = vi.fn();
    const consoleDebugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

    renderWithAuth(<RealtimeHarness onSnapshotInvalidated={onInvalidated} />);

    await waitFor(() => {
      expect(screen.getByTestId('rt-status')).toHaveTextContent('connected');
    });

    expect(capturedAuthHeader).toBe('Bearer mock-access:patient.demo@medibook.local');
    expect(capturedUrl).not.toContain('token');
    expect(screen.getByText('Trực tuyến')).toBeInTheDocument();

    // dup-1 fired only once; bad-json and unknown.future.event were safely ignored
    expect(onInvalidated).toHaveBeenCalledTimes(1);
    expect(onInvalidated).toHaveBeenCalledWith(['appointments']);

    // Ensure no PHI was logged
    const loggedText = consoleDebugSpy.mock.calls.flat().join(' ');
    expect(loggedText).not.toContain('Nguyen Van A');
    consoleDebugSpy.mockRestore();
  });

  it('reconnects after stream drop and triggers REST snapshot resync', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    let attempt = 0;
    server.use(
      http.get(env.VITE_SSE_URL, () => {
        attempt += 1;
        if (attempt === 1) {
          // First stream closes immediately -> triggers reconnect
          return createSseResponse([': ping\n\n'], false);
        }
        return createSseResponse([': ping\n\n'], true);
      }),
    );

    const onInvalidated = vi.fn();
    renderWithAuth(<RealtimeHarness onSnapshotInvalidated={onInvalidated} backoffBaseMs={15} />);

    await waitFor(
      () => {
        expect(attempt).toBeGreaterThanOrEqual(2);
      },
      { timeout: 2500 },
    );

    await waitFor(
      () => {
        expect(onInvalidated).toHaveBeenCalledWith([
          'appointments',
          'queue-tickets',
          'notifications',
        ]);
      },
      { timeout: 2500 },
    );
  });

  it('stops retrying when server returns 401', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    let attempts = 0;
    server.use(
      http.get(env.VITE_SSE_URL, () => {
        attempts += 1;
        return HttpResponse.json(
          { status: 401, code: 'UNAUTHORIZED', detail: 'Token hết hạn.' },
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );

    renderWithAuth(<RealtimeHarness backoffBaseMs={10} />);

    await waitFor(() => {
      expect(attempts).toBe(1);
      expect(screen.getByTestId('rt-status')).toHaveTextContent('offline');
    });

    // Give a brief moment to confirm it does not retry
    await new Promise((r) => setTimeout(r, 60));
    expect(attempts).toBe(1);
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument();
  });

  it('renders RealtimeConnectionBadge states and last sync time', () => {
    const { rerender } = render(
      <RealtimeConnectionBadge status="connected" lastSyncAt="2026-11-29T10:15:30.000Z" />,
    );
    expect(screen.getByText('Trực tuyến')).toBeInTheDocument();
    expect(document.querySelector('.realtime-badge__sync')).toBeInTheDocument();

    rerender(<RealtimeConnectionBadge status="reconnecting" />);
    expect(screen.getByText('Đang đồng bộ lại')).toBeInTheDocument();

    rerender(<RealtimeConnectionBadge status="offline" />);
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument();
  });
});
