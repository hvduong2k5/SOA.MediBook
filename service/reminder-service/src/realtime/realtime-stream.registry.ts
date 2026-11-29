import { ConfigService } from '@nestjs/config';
import { HttpException, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Principal } from '../auth/auth.types';
import { canReceiveProjection } from './realtime-access';
import { RealtimeProjection } from './realtime-projection';

type Stream = { principal: Principal; response: Response; heartbeat: NodeJS.Timeout; expires: NodeJS.Timeout; closed: boolean };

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
    const userAttempts = this.recordAttempt(userKey, now);
    const ipAttempts = this.recordAttempt(ipKey, now);
    const userStreams = [...this.streams.values()].filter((stream) => stream.principal.userId === principal.userId).length;
    const ipStreams = [...this.streams.values()].filter((stream) => (stream as Stream & { ipKey?: string }).ipKey === ipKey).length;
    const maxTotal = this.setting('REMINDER_SSE_MAX_CONNECTIONS', 500);
    const maxPerUser = this.setting('REMINDER_SSE_MAX_PER_USER', 3);
    const maxPerIp = this.setting('REMINDER_SSE_MAX_PER_IP', 20);
    const ratePerMinute = this.setting('REMINDER_SSE_RATE_LIMIT_PER_MINUTE', 10);
    const limited = this.streams.size >= maxTotal || userStreams >= maxPerUser || ipStreams >= maxPerIp ||
      userAttempts.length > ratePerMinute || ipAttempts.length > ratePerMinute * 6;
    response.setHeader('X-RateLimit-Limit', String(ratePerMinute));
    response.setHeader('X-RateLimit-Remaining', String(Math.max(0, ratePerMinute - userAttempts.length)));
    response.setHeader('X-RateLimit-Reset', String(Math.ceil((now + 60_000) / 1000)));
    if (limited) {
      response.setHeader('Retry-After', '60');
      throw new HttpException({ code: 'REALTIME_RATE_LIMITED', message: 'Realtime connection limit exceeded.' }, 429);
    }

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
    if (end && !stream.response.writableEnded) stream.response.end();
  }

  private recordAttempt(key: string, now: number): number[] {
    if (this.attempts.size > 5_000) {
      for (const [candidate, times] of this.attempts) {
        if (!times.some((at) => at > now - 60_000)) this.attempts.delete(candidate);
      }
    }
    const live = (this.attempts.get(key) ?? []).filter((at) => at > now - 60_000);
    live.push(now);
    this.attempts.set(key, live);
    return live;
  }

  private setting(name: string, fallback: number): number {
    const parsed = Number(this.config.get<string>(name));
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }
}
