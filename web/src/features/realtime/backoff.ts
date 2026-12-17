/**
 * Reconnect timing for the SSE client.
 *
 * The server can reject a reconnect with 429 (Gateway general rate limit or
 * Reminder Service realtime connection limit). Reconnecting faster than the
 * advertised window keeps that window alive, so every delay here is a lower
 * bound: exponential backoff, the SSE `retry:` hint and the rate-limit window
 * are combined with `max`, never with the smallest value.
 */

/** Hard ceiling for a reconnect wait, even when a server hint asks for more. */
export const MAX_RECONNECT_DELAY_MS = 5 * 60_000;

/**
 * Exponential backoff with jitter.
 *
 * Returns the delay in milliseconds for a given attempt (0-indexed).
 * Delay formula: min(base * 2^attempt, cap) + rand(0, jitter)
 */
export function calcBackoff(
  attempt: number,
  base = 1000,
  cap = 30_000,
  jitter = 1000,
): number {
  const exp = Math.min(base * Math.pow(2, attempt), cap);
  return exp + Math.random() * jitter;
}

/**
 * Parse `Retry-After` (delta-seconds or HTTP-date) into milliseconds from now.
 * Returns null when the header is absent or invalid.
 */
export function parseRetryAfterMs(
  value: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Number(trimmed) * 1000);
  }
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - nowMs);
}

/**
 * Parse `X-RateLimit-Reset` into milliseconds from now.
 *
 * Both the API Gateway and the Reminder Service publish an epoch timestamp in
 * seconds; accept a millisecond epoch too so a future publisher cannot make the
 * client wait for decades.
 */
export function parseRateLimitResetMs(
  value: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (!value) return null;
  const parsed = Number(value.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  const resetAtMs = parsed > 1e12 ? parsed : parsed * 1000;
  return Math.max(0, resetAtMs - nowMs);
}

export interface ReconnectDelayInput {
  /** 0-indexed consecutive failed attempts. */
  attempt: number;
  baseMs?: number;
  capMs?: number;
  jitterMs?: number;
  /** Server hint from an SSE `retry:` frame; kept as a floor until reconnect succeeds. */
  retryHintMs?: number | null;
  /** Absolute timestamp (ms) before which reconnecting is pointless (429 window). */
  rateLimitUntilMs?: number | null;
  nowMs?: number;
}

/**
 * Delay before the next SSE reconnect: the largest of exponential backoff, the
 * server `retry:` hint and the remaining rate-limit window.
 */
export function calcReconnectDelay({
  attempt,
  baseMs = 1000,
  capMs = 30_000,
  jitterMs = 1000,
  retryHintMs,
  rateLimitUntilMs,
  nowMs = Date.now(),
}: ReconnectDelayInput): number {
  const backoff = calcBackoff(attempt, baseMs, capMs, jitterMs);
  const hint = retryHintMs ?? 0;
  const rateLimitWait = Math.max(0, (rateLimitUntilMs ?? 0) - nowMs);
  return Math.min(MAX_RECONNECT_DELAY_MS, Math.max(backoff, hint, rateLimitWait));
}
