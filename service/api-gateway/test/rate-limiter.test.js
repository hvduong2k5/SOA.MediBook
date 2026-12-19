const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  FixedWindowRateLimiter,
  GatewayRateLimiter,
  isSensitiveAuthRoute,
  rateLimitKey,
} = require('../src/rate-limiter.ts');

test('gateway limiter enforces a fixed per-client window and resets after expiry', () => {
  let now = 10_000;
  const limiter = new FixedWindowRateLimiter(2, 1_000, () => now);
  assert.deepEqual(limiter.consume('client-a'), {
    allowed: true, limit: 2, remaining: 1, resetAt: 11_000, retryAfterSeconds: 1,
  });
  assert.equal(limiter.consume('client-a').allowed, true);
  assert.equal(limiter.consume('client-a').allowed, false);
  assert.equal(limiter.consume('client-b').allowed, true);

  now = 11_000;
  assert.equal(limiter.consume('client-a').allowed, true);
});

test('rateLimitKey buckets by verified user sub when present, otherwise by client IP', () => {
  assert.equal(rateLimitKey({ clientIp: '203.0.113.1', userId: 'user-1' }), 'user:user-1');
  assert.equal(rateLimitKey({ clientIp: '203.0.113.1' }), 'ip:203.0.113.1');
  assert.equal(rateLimitKey({ clientIp: '203.0.113.1', userId: '' }), 'ip:203.0.113.1');
});

test('per-user bucket is shared across IPs and separate between users on the same IP', () => {
  const gateway = new GatewayRateLimiter(
    new FixedWindowRateLimiter(2, 60_000),
    new FixedWindowRateLimiter(100, 60_000),
  );
  const me = (clientIp, userId) => ({ clientIp, userId, method: 'GET', path: '/api/v1/auth/me' });

  assert.equal(gateway.consume(me('203.0.113.1', 'user-a')).allowed, true);
  // Same user from another IP shares the same bucket.
  assert.equal(gateway.consume(me('203.0.113.2', 'user-a')).allowed, true);
  const limited = gateway.consume(me('203.0.113.3', 'user-a'));
  assert.equal(limited.allowed, false);
  assert.equal(limited.bucket, 'general');
  // A different user on the first IP has its own bucket.
  assert.equal(gateway.consume(me('203.0.113.1', 'user-b')).allowed, true);
  // Anonymous requests fall back to the IP bucket.
  const anon = { clientIp: '203.0.113.9', method: 'GET', path: '/api/v1/provider/doctors' };
  assert.equal(gateway.consume(anon).allowed, true);
  assert.equal(gateway.consume(anon).allowed, true);
  assert.equal(gateway.consume(anon).allowed, false);
});

test('sensitive auth routes get a stricter bucket on top of the general bucket', () => {
  assert.equal(isSensitiveAuthRoute('POST', '/api/v1/auth/login'), true);
  assert.equal(isSensitiveAuthRoute('POST', '/api/v1/auth/register'), true);
  assert.equal(isSensitiveAuthRoute('POST', '/api/v1/auth/refresh'), true);
  assert.equal(isSensitiveAuthRoute('GET', '/api/v1/auth/login'), false);
  assert.equal(isSensitiveAuthRoute('POST', '/api/v1/auth/logout'), false);
  assert.equal(isSensitiveAuthRoute('POST', '/api/v1/auth/login/extra'), false);

  const gateway = new GatewayRateLimiter(
    new FixedWindowRateLimiter(100, 60_000),
    new FixedWindowRateLimiter(2, 60_000),
  );
  const login = { clientIp: '198.51.100.7', method: 'POST', path: '/api/v1/auth/login' };

  const first = gateway.consume(login);
  assert.equal(first.allowed, true);
  assert.equal(first.bucket, 'auth');
  assert.equal(first.result.limit, 2);
  assert.equal(gateway.consume(login).allowed, true);
  const limited = gateway.consume(login);
  assert.equal(limited.allowed, false);
  assert.equal(limited.bucket, 'auth');
  assert.equal(limited.result.limit, 2);
  assert.ok(limited.result.retryAfterSeconds >= 1);

  // Non-sensitive routes from the same IP are not charged to the auth bucket.
  const other = gateway.consume({ clientIp: '198.51.100.7', method: 'POST', path: '/api/v1/auth/logout' });
  assert.equal(other.allowed, true);
  assert.equal(other.bucket, 'general');
});
