import { ConfigService } from '@nestjs/config';
import { HttpException, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Principal } from '../auth/auth.types';
import { canReceiveProjection } from './realtime-access';
import { RealtimeProjection } from './realtime-projection';

type Stream = { principal: Principal; response: Response; heartbeat: NodeJS.Timeout; expires: NodeJS.Timeout; closed: boolean };

const ATTEMPT_WINDOW_MS = 60_000;

@Injectable()
export class RealtimeStreamRegistry implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeStreamRegistry.name);
  private readonly streams = new Map<string, Stream>();
  private readonly attempts = new Map<string, number[]>();

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  onModuleDestroy(): void {
    for (const id of this.streams.keys()) this.close(id);
  }

  open(request: Request, response: Response, principal: Principal): void {
    const userKey = `user:${principal.userId}`;
    const ipKey = `ip:${request.ip || request.socket.remoteAddress || 'unknown'}`;
    const now = Date.now();
    const maxTotal = this.setting('REMINDER_SSE_MAX_CONNECTIONS', 500);
    const maxPerUser = this.setting('REMINDER_SSE_MAX_PER_USER', 3);
    const maxPerIp = this.setting('REMINDER_SSE_MAX_PER_IP', 20);
    const ratePerMinute = this.setting('REMINDER_SSE_RATE_LIMIT_PER_MINUTE', 10);
    const userAttempts = this.recentAttempts(userKey, now);
    const ipAttempts = this.recentAttempts(ipKey, now);
    const userStreams = [...this.streams.values()].filter((stream) => stream.principal.userId === principal.userId).length;
    const ipStreams = [...this.streams.values()].filter((stream) => (stream as Stream & { ipKey?: string }).ipKey === ipKey).length;
    const rateLimitedByUser = userStreams > 0 && userAttempts.length >= ratePerMinute;
    const rateLimitedByIp = ipAttempts.length >= ratePerMinute * 6;
    const rateLimited = rateLimitedByUser || rateLimitedByIp;
    const connectionLimited = this.streams.size >= maxTotal || userStreams >= maxPerUser || ipStreams >= maxPerIp;
    const userResetAt = (userAttempts[0] ?? now) + ATTEMPT_WINDOW_MS;
    const ipResetAt = (ipAttempts[0] ?? now) + ATTEMPT_WINDOW_MS;
    const retryAfterSeconds = rateLimited
      ? Math.max(1, Math.ceil(Math.max(
          rateLimitedByUser ? userResetAt - now : 0,
          rateLimitedByIp ? ipResetAt - now : 0,
        ) / 1000))
      : 60;
    if (rateLimited || connectionLimited) {
      this.setRateLimitHeaders(response, ratePerMinute, userAttempts.length, userResetAt);
      response.setHeader('Retry-After', String(retryAfterSeconds));
      throw new HttpException({ code: 'REALTIME_RATE_LIMITED', message: 'Realtime connection limit exceeded.' }, 429);
    }
    // Only accepted opens count toward the sliding window: a client stuck in a
    // 429 retry loop must not keep extending its own lockout.
    this.recordAttempt(userKey, now);
    this.recordAttempt(ipKey, now);
    this.setRateLimitHeaders(response, ratePerMinute, userAttempts.length + 1, userResetAt);

    const id = randomUUID();
    const remaining = Math.max(1, principal.expiresAt - now);
    const stream = {} as Stream & { ipKey: string };
    stream.principal = principal;
    stream.response = response;
    stream.closed = false;
    stream.ipKey = ipKey;
    stream.heartbeat = setInterval(() => {
      if (Date.now() >= principal.expiresAt) return this.close(id);
      if (!response.write(': ping\n\n')) this.close(id);
    }, 25_000);
    stream.expires = setTimeout(() => this.close(id), remaining);
    this.streams.set(id, stream);

    const cleanup = () => this.close(id, false);
    request.once('aborted', cleanup);
    response.once('close', cleanup);
    response.status(200);
    response.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    if (!response.write('retry: 5000\n\n')) this.close(id);
  }

  broadcast(projection: RealtimeProjection): void {
    const frame = `event: ${projection.name}\ndata: ${JSON.stringify({ eventId: projection.eventId, occurredAt: projection.occurredAt, data: projection.data })}\n\n`;
    for (const [id, stream] of this.streams) {
      if (stream.closed) continue;
      if (Date.now() >= stream.principal.expiresAt) {
        this.close(id);
      } else if (canReceiveProjection(stream.principal, projection) && !stream.response.write(frame)) {
        this.logger.warn('Closing a slow realtime stream; client must fetch a REST snapshot after reconnect.');
        this.close(id);
      }
    }
  }

  private close(id: string, end = true): void {
    const stream = this.streams.get(id);
    if (!stream || stream.closed) return;
    stream.closed = true;
    clearInterval(stream.heartbeat);
    clearTimeout(stream.expires);
    this.streams.delete(id);
    // The per-principal sliding window only guards churn while that principal
    // still holds a stream. When the last one closes (tab reload, account
    // switch, network drop) the next open is a fresh connection, not an extra
    // one, so it must not inherit the old window. The per-IP window is kept as
    // the anti-churn backstop for clients that open/close in a loop.
    const userKey = `user:${stream.principal.userId}`;
    if (![...this.streams.values()].some((live) => live.principal.userId === stream.principal.userId)) {
      this.attempts.delete(userKey);
    }
    if (end && !stream.response.writableEnded) stream.response.end();
  }

  /** Sliding-window attempts for a key. Does not record a new attempt. */
  private recentAttempts(key: string, now: number): number[] {
    if (this.attempts.size > 5_000) {
      for (const [candidate, times] of this.attempts) {
        if (!times.some((at) => at > now - ATTEMPT_WINDOW_MS)) this.attempts.delete(candidate);
      }
    }
    return (this.attempts.get(key) ?? []).filter((at) => at > now - ATTEMPT_WINDOW_MS);
  }

  private recordAttempt(key: string, now: number): void {
    this.attempts.set(key, [...this.recentAttempts(key, now), now]);
  }

  private setRateLimitHeaders(response: Response, limit: number, used: number, resetAt: number): void {
    response.setHeader('X-RateLimit-Limit', String(limit));
    response.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - used)));
    response.setHeader('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
  }

  private setting(name: string, fallback: number): number {
    const parsed = Number(this.config.get<string>(name));
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }
}
