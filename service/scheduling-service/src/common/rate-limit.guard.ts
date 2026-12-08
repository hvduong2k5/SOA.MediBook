import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { APP_CONFIG, AppConfig } from '../config';
import { ProblemException } from './problem-details';

/**
 * Sliding-window rate limiter (per user, else per IP). 429 carries Retry-After and X-RateLimit-* headers.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const { max, windowMs } = this.config.rateLimit;
    const req = context.switchToHttp().getRequest<Request & { principal?: { userId: string } }>();
    const key = req.principal?.userId ?? `ip:${req.ip}`;
    const now = Date.now();

    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (timestamps.length >= max) {
      const resetAtMs = timestamps[0] + windowMs;
      throw new ProblemException(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMIT_EXCEEDED',
        'Vượt quá giới hạn số lượt gọi API.',
        undefined,
        {
          'Retry-After': String(Math.max(1, Math.ceil((resetAtMs - now) / 1000))),
          'X-RateLimit-Limit': String(max),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(resetAtMs / 1000)),
        },
      );
    }

    timestamps.push(now);
    this.hits.set(key, timestamps);
    return true;
  }
}
