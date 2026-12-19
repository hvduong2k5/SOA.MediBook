import { useCallback, useEffect, useRef, useState } from 'react';
import { env } from '@/lib/env';
import { useAuth } from '@/features/auth/AuthContext';
import type { RealtimeStatus } from '@/components/ui/RealtimeConnectionBadge/RealtimeConnectionBadge';
import { parseSseChunk } from './sseParser';
import {
  calcReconnectDelay,
  parseRateLimitResetMs,
  parseRetryAfterMs,
} from './backoff';
import {
  EVENT_TOPIC_MAP,
  KNOWN_EVENT_TYPES,
  type OnSnapshotInvalidated,
  type SseFrame,
} from './sseTypes';

/** Heartbeat timeout: if no data/ping received for this long, treat as lost. */
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;
const MAX_SEEN_EVENT_IDS = 500;

export interface UseRealtimeConnectionOptions {
  /** Called whenever the SSE signal requires a REST snapshot refetch. */
  onSnapshotInvalidated?: OnSnapshotInvalidated;
  /** Disable the hook (e.g. for Guest). */
  disabled?: boolean;
  /** Override SSE URL (defaults to env.VITE_SSE_URL). */
  url?: string;
  /** Override heartbeat timeout in ms (defaults to 45s). */
  heartbeatTimeoutMs?: number;
  /** Override backoff base in ms (useful in tests). */
  backoffBaseMs?: number;
}

export interface UseRealtimeConnectionResult {
  status: RealtimeStatus;
  /** ISO string of when the last event / heartbeat was received. */
  lastSyncAt: string | null;
}

/**
 * Manages the SSE connection to /api/v1/realtime/stream.
 *
 * - Uses fetch() + ReadableStream (not EventSource) so the Authorization
 *   header can be sent.
 * - Token is never placed in the query string.
 * - Reconnects with exponential back-off + jitter on network loss.
 * - On 429/503, waits for Retry-After / X-RateLimit-Reset before reconnecting
 *   (the 429 window is never extended by retrying into it).
 * - Stops on 401/403 (session-expired path handled by AuthContext).
 * - Deduplicates events by id.
 * - Ignores unknown or malformed frames without throwing UI errors or logging PHI.
 * - After every reconnect, fires onSnapshotInvalidated for all topics
 *   so REST data is refreshed from the server.
 * - Keeps a single stream per mounted consumer: the StrictMode double effect
 *   is aborted before its fetch is dispatched (see realtime.test.tsx).
 */
export function useRealtimeConnection({
  onSnapshotInvalidated,
  disabled = false,
  url = env.VITE_SSE_URL,
  heartbeatTimeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS,
  backoffBaseMs = 1000,
}: UseRealtimeConnectionOptions = {}): UseRealtimeConnectionResult {
  const { user, getAccessToken } = useAuth();
  const [status, setStatus] = useState<RealtimeStatus>('offline');
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const heartbeatRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenIds = useRef<string[]>([]);
  /** `retry:` hint from the server; a floor for reconnect delays until success. */
  const retryHintRef = useRef<number | null>(null);
  /** Absolute time (ms) before which a reconnect would hit the 429 window again. */
  const rateLimitUntilRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const mountedRef = useRef(true);
  const onInvalidatedRef = useRef<OnSnapshotInvalidated | undefined>(onSnapshotInvalidated);

  useEffect(() => {
    onInvalidatedRef.current = onSnapshotInvalidated;
  }, [onSnapshotInvalidated]);

  const touchHeartbeat = useCallback(() => {
    setLastSyncAt(new Date().toISOString());
    if (heartbeatRef.current) clearTimeout(heartbeatRef.current);
    heartbeatRef.current = setTimeout(() => {
      // Heartbeat timed out — abort stream so the loop reconnects
      abortRef.current?.abort();
    }, heartbeatTimeoutMs);
  }, [heartbeatTimeoutMs]);

  const handleFrame = useCallback(
    (frame: SseFrame) => {
      touchHeartbeat();

      // Respect server-requested retry delay
      if (frame.retry !== undefined) {
        retryHintRef.current = frame.retry;
      }

      // Dedupe by event id (FIFO bounded set)
      if (frame.id) {
        if (seenIds.current.includes(frame.id)) return;
        seenIds.current.push(frame.id);
        if (seenIds.current.length > MAX_SEEN_EVENT_IDS) {
          seenIds.current.shift();
        }
      }

      const eventType = frame.event;
      if (!eventType) return;

      if (!KNOWN_EVENT_TYPES.has(eventType)) {
        // Log only event type name — never payload or PHI
        console.debug('[realtime] unknown event type, skipping:', eventType);
        return;
      }

      // Validate JSON payload safely if present; malformed JSON never throws UI error
      if (frame.data) {
        try {
          JSON.parse(frame.data);
        } catch {
          console.debug('[realtime] malformed JSON frame for event:', eventType);
          return;
        }
      }

      const topics = EVENT_TOPIC_MAP[eventType as keyof typeof EVENT_TOPIC_MAP];
      if (topics && topics.length > 0) {
        onInvalidatedRef.current?.(topics);
      }
    },
    [touchHeartbeat],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (disabled || !user) {
      setStatus('offline');
      return;
    }

    let cancelled = false;
    // A new principal (login/logout/account switch) starts from a clean slate:
    // the previous session's backoff attempt, retry hint, rate-limit window and
    // dedupe ids must not leak into the next stream. Keeping the old 429 wait
    // here would delay a fresh account by up to a minute for no reason.
    attemptRef.current = 0;
    retryHintRef.current = null;
    rateLimitUntilRef.current = null;
    seenIds.current = [];
    // Defensive: never leave a stream from the previous effect run alive. The
    // cleanup below already aborts it, but aborting here as well guarantees a
    // single stream per consumer even if a future refactor drops the cleanup.
    abortRef.current?.abort();
    if (heartbeatRef.current) clearTimeout(heartbeatRef.current);

    async function connect() {
      while (!cancelled && mountedRef.current) {
        const attempt = attemptRef.current;
        const isReconnect = attempt > 0;

        const abort = new AbortController();
        abortRef.current = abort;

        try {
          const token = await getAccessToken();
          if (cancelled) break;
          if (!token) {
            setStatus('offline');
            break;
          }

          if (isReconnect) {
            setStatus('reconnecting');
          }

          const response = await fetch(url, {
            signal: abort.signal,
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'text/event-stream',
              'Cache-Control': 'no-cache',
            },
          });

          if (response.status === 401 || response.status === 403) {
            console.debug('[realtime] stream closed, status:', response.status);
            setStatus('offline');
            break;
          }

          if (!response.ok || !response.body) {
            // Honour the server's rate-limit window instead of retrying into it.
            // `Retry-After` wins because both services make it more precise than
            // the window-based `X-RateLimit-Reset`.
            const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
            const resetMs =
              retryAfterMs === null
                ? parseRateLimitResetMs(response.headers.get('X-RateLimit-Reset'))
                : null;
            const waitMs = Math.max(retryAfterMs ?? 0, resetMs ?? 0);
            if (waitMs > 0) {
              rateLimitUntilRef.current = Date.now() + waitMs;
            }
            throw new Error(`SSE HTTP ${response.status}`);
          }

          setStatus('connected');
          attemptRef.current = 0;
          retryHintRef.current = null;
          rateLimitUntilRef.current = null;
          touchHeartbeat();

          // After reconnect, refetch REST snapshots so UI never relies on stale/missed state
          if (isReconnect) {
            onInvalidatedRef.current?.(['appointments', 'queue-tickets', 'notifications']);
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (!cancelled) {
            const { done, value } = await reader.read();
            if (done || cancelled) break;

            // Any chunk (including ': ping' heartbeat comment) refreshes heartbeat
            touchHeartbeat();

            const chunk = decoder.decode(value, { stream: true });
            const { frames, leftover } = parseSseChunk(buffer, chunk);
            buffer = leftover;

            for (const frame of frames) {
              handleFrame(frame);
            }
          }

          reader.releaseLock();
        } catch (err) {
          if (cancelled) break;
          if ((err as Error)?.name !== 'AbortError') {
            console.debug('[realtime] connection error:', (err as Error)?.message ?? 'unknown');
          }
        }

        if (cancelled) break;
        if (heartbeatRef.current) clearTimeout(heartbeatRef.current);

        setStatus('reconnecting');

        const delay = calcReconnectDelay({
          attempt: attemptRef.current,
          baseMs: backoffBaseMs,
          retryHintMs: retryHintRef.current,
          rateLimitUntilMs: rateLimitUntilRef.current,
        });
        attemptRef.current += 1;

        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, delay);
          abort.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
      }

      if (!cancelled) {
        setStatus('offline');
      }
    }

    void connect();

    return () => {
      cancelled = true;
      abortRef.current?.abort();
      if (heartbeatRef.current) clearTimeout(heartbeatRef.current);
    };
  }, [disabled, user, url, backoffBaseMs, getAccessToken, handleFrame, touchHeartbeat]);

  return { status, lastSyncAt };
}
