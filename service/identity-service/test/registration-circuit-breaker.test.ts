import assert from 'node:assert/strict';
import test from 'node:test';
import { RegistrationCircuitBreaker } from '../src/auth/registration-circuit-breaker';

test('opens after repeated Consumer failures and permits a retry after the cooldown', () => {
  let now = 10_000;
  const breaker = new RegistrationCircuitBreaker(3, 15_000, () => now);

  breaker.recordFailure();
  breaker.recordFailure();
  assert.equal(breaker.retryAfterSeconds(), 0);
  breaker.recordFailure();
  assert.equal(breaker.retryAfterSeconds(), 15);

  now += 5_500;
  assert.equal(breaker.retryAfterSeconds(), 10);
  now += 9_500;
  assert.equal(breaker.retryAfterSeconds(), 0);

  const probe = breaker.tryAcquire();
  assert.equal(probe.allowed, true);
  assert.equal(probe.halfOpenProbe, true);
  assert.equal(breaker.tryAcquire().allowed, false, 'only one half-open probe is admitted');
  breaker.recordSuccess();
  assert.equal(breaker.tryAcquire().allowed, true);
  breaker.recordFailure();
  assert.equal(breaker.retryAfterSeconds(), 0, 'a successful probe resets the consecutive failure count');
});
