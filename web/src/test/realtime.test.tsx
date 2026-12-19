import { describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { AuthProvider, useAuth } from '@/features/auth/AuthContext';
import { parseSseChunk } from '@/features/realtime/sseParser';
import {
  calcReconnectDelay,
  parseRateLimitResetMs,
  parseRetryAfterMs,
} from '@/features/realtime/backoff';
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

/** Opens the realtime hook and can log in as another demo account mid-test. */
function PrincipalSwitchHarness({ backoffBaseMs = 20 }: { backoffBaseMs?: number }) {
  const { login } = useAuth();
  const { status } = useRealtimeConnection({ backoffBaseMs });
  return (
    <div>
      <span data-testid="rt-status">{status}</span>
      <button
        type="button"
        onClick={() =>
          void login({ email: 'doctor.demo@medibook.local', password: 'MediBookDemo123!' })
        }
      >
        switch-account
      </button>
    </div>
  );
}

/** SSE handler that tracks how many client streams are open at once. */
function trackedSseHandler(state: { requests: number; active: number }) {
  return http.get(env.VITE_SSE_URL, ({ request }) => {
    state.requests += 1;
    state.active += 1;
    let closed = false;
    const release = () => {
      if (!closed) {
        closed = true;
        state.active -= 1;
      }
    };
    // jsdom/MSW does not always propagate fetch abort to the body stream's
    // cancel(); the request signal is the reliable abort evidence.
    request.signal.addEventListener('abort', release, { once: true });
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': ping\n\n'));
      },
      cancel: release,
    });
    return new HttpResponse(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  });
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

describe('reconnect delay', () => {
  it('parses Retry-After delta-seconds and HTTP dates', () => {
    expect(parseRetryAfterMs('60')).toBe(60_000);
    expect(parseRetryAfterMs('1.5')).toBe(1500);
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs('not-a-date')).toBeNull();

    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(parseRetryAfterMs('Thu, 01 Jan 2026 00:00:30 GMT', now)).toBe(30_000);
  });

  it('parses X-RateLimit-Reset epoch seconds (and milliseconds)', () => {
    const now = 1_700_000_000_000;
    expect(parseRateLimitResetMs(String((now + 45_000) / 1000), now)).toBe(45_000);
    expect(parseRateLimitResetMs(String(now + 45_000), now)).toBe(45_000);
    expect(parseRateLimitResetMs('0', now)).toBeNull();
    expect(parseRateLimitResetMs(undefined, now)).toBeNull();
  });

  it('never reconnects before the rate-limit window ends', () => {
    const now = 5_000;
    const delay = calcReconnectDelay({
      attempt: 0,
      baseMs: 1000,
      jitterMs: 0,
      rateLimitUntilMs: now + 30_000,
      nowMs: now,
    });
    expect(delay).toBe(30_000);
  });

  it('keeps growing after a server retry hint instead of pinning to it', () => {
    const first = calcReconnectDelay({ attempt: 0, baseMs: 1000, jitterMs: 0, retryHintMs: 5000 });
    const later = calcReconnectDelay({ attempt: 4, baseMs: 1000, jitterMs: 0, retryHintMs: 5000 });
    expect(first).toBe(5000);
    expect(later).toBe(16_000);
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

  it('waits for Retry-After on 429 and shows "Đang đồng bộ lại" without spamming reconnects', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    let attempts = 0;
    server.use(
      http.get(env.VITE_SSE_URL, () => {
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json(
            { status: 429, code: 'REALTIME_RATE_LIMITED', detail: 'Quá giới hạn kết nối realtime.' },
            {
              status: 429,
              headers: {
                'Content-Type': 'application/problem+json',
                'Retry-After': '1',
                'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 60),
              },
            },
          );
        }
        return createSseResponse([': ping\n\n'], true);
      }),
    );

    renderWithAuth(<RealtimeHarness backoffBaseMs={10} />);

    await waitFor(() => {
      expect(attempts).toBe(1);
    });
    expect(screen.getByTestId('rt-status')).toHaveTextContent('reconnecting');
    expect(screen.getByText('Đang đồng bộ lại')).toBeInTheDocument();

    // Retry-After (1s) must win over the 10ms backoff base.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(attempts).toBe(1);

    await waitFor(() => expect(attempts).toBe(2), { timeout: 2000 });
    await waitFor(() => expect(screen.getByTestId('rt-status')).toHaveTextContent('connected'));
  });

  it('does not reconnect faster than Retry-After while the server keeps returning 429', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    let attempts = 0;
    server.use(
      http.get(env.VITE_SSE_URL, () => {
        attempts += 1;
        return HttpResponse.json(
          { status: 429, code: 'REALTIME_RATE_LIMITED' },
          { status: 429, headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '1' } },
        );
      }),
    );

    renderWithAuth(<RealtimeHarness backoffBaseMs={10} />);

    await waitFor(() => expect(attempts).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(attempts).toBe(1);

    await waitFor(() => expect(attempts).toBe(2), { timeout: 1500 });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(attempts).toBe(2);
  });

  it('opens a single SSE connection under StrictMode double effects', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    let attempts = 0;
    server.use(
      http.get(env.VITE_SSE_URL, () => {
        attempts += 1;
        return createSseResponse([': ping\n\n'], true);
      }),
    );

    renderWithAuth(
      <StrictMode>
        <RealtimeHarness backoffBaseMs={10} />
      </StrictMode>,
    );

    await waitFor(() => expect(screen.getByTestId('rt-status')).toHaveTextContent('connected'));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(attempts).toBe(1);
  });

  it('aborts the previous stream before opening the next one when the principal changes', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    const state = { requests: 0, active: 0 };
    server.use(trackedSseHandler(state));

    renderWithAuth(<PrincipalSwitchHarness />);

    await waitFor(() => expect(state.requests).toBe(1));
    await waitFor(() => expect(screen.getByTestId('rt-status')).toHaveTextContent('connected'));
    expect(state.active).toBe(1);

    fireEvent.click(screen.getByText('switch-account'));

    await waitFor(() => expect(state.requests).toBe(2));
    await waitFor(() => expect(screen.getByTestId('rt-status')).toHaveTextContent('connected'));
    // The old stream was cancelled, so only the new principal's stream is live.
    expect(state.active).toBe(1);
  });

  it('does not inherit the previous principal rate-limit window after switching accounts', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    let requests = 0;
    server.use(
      http.get(env.VITE_SSE_URL, () => {
        requests += 1;
        if (requests === 1) {
          return HttpResponse.json(
            { status: 429, code: 'REALTIME_RATE_LIMITED' },
            {
              status: 429,
              headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '60' },
            },
          );
        }
        if (requests === 2) {
          return HttpResponse.json(
            { status: 503, code: 'DOWNSTREAM_UNAVAILABLE' },
            { status: 503, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return createSseResponse([': ping\n\n'], true);
      }),
    );

    renderWithAuth(<PrincipalSwitchHarness />);

    await waitFor(() => expect(requests).toBe(1));
    await waitFor(() => expect(screen.getByTestId('rt-status')).toHaveTextContent('reconnecting'));

    fireEvent.click(screen.getByText('switch-account'));

    // The new principal probes immediately, and its retry after a plain 503
    // must not inherit the old principal's 60s window (that would keep
    // requests at 2 for a minute).
    await waitFor(() => expect(requests).toBe(2), { timeout: 2500 });
    await waitFor(() => expect(requests).toBe(3), { timeout: 2500 });
    await waitFor(() => expect(screen.getByTestId('rt-status')).toHaveTextContent('connected'));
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
