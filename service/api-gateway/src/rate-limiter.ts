export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

type Window = { count: number; resetAt: number };

export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, Window>();
  private operations = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new Error('Rate-limit limit and window must be positive integers.');
    }
  }

  consume(key: string): RateLimitResult {
    const now = this.now();
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, window);
    }
    window.count += 1;
    this.operations += 1;

    if (this.operations % 256 === 0) {
      for (const [candidate, value] of this.windows) {
        if (value.resetAt <= now) this.windows.delete(candidate);
      }
    }

    const allowed = window.count <= this.limit;
    return {
      allowed,
      limit: this.limit,
      remaining: Math.max(0, this.limit - window.count),
      resetAt: window.resetAt,
      retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - now) / 1000)),
    };
  }
}

export interface RateLimitIdentity {
  clientIp: string;
  userId?: string;
  method: string;
  path: string;
}

export type RateLimitBucket = 'general' | 'auth';

export interface GatewayRateLimitResult {
  allowed: boolean;
  bucket: RateLimitBucket;
  result: RateLimitResult;
}

export function rateLimitKey(identity: Pick<RateLimitIdentity, 'clientIp' | 'userId'>): string {
  return identity.userId ? `user:${identity.userId}` : `ip:${identity.clientIp}`;
}

const sensitiveAuthPaths = new Set(['/api/v1/auth/login', '/api/v1/auth/register', '/api/v1/auth/refresh']);

export function isSensitiveAuthRoute(method: string, path: string): boolean {
  return method.toUpperCase() === 'POST' && sensitiveAuthPaths.has(path);
}

export class GatewayRateLimiter {
  constructor(
    private readonly generalLimiter: FixedWindowRateLimiter,
    private readonly authLimiter: FixedWindowRateLimiter,
  ) {}

  consume(identity: RateLimitIdentity): GatewayRateLimitResult {
    const key = rateLimitKey(identity);
    const general = this.generalLimiter.consume(key);
    if (!general.allowed) return { allowed: false, bucket: 'general', result: general };
    if (!isSensitiveAuthRoute(identity.method, identity.path)) {
      return { allowed: true, bucket: 'general', result: general };
    }
    const auth = this.authLimiter.consume(key);
    return { allowed: auth.allowed, bucket: 'auth', result: auth };
  }
}
