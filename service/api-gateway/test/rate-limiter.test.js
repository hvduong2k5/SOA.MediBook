const assert = require('node:assert/strict');
const { test } = require('node:test');
const { FixedWindowRateLimiter } = require('../src/rate-limiter.ts');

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
