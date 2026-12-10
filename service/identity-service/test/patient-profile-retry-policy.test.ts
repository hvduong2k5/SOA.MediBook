import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPatientProfileRetryStep } from '../src/patient-link/patient-profile-retry-policy';

const queue = 'q.identity.patient-profile-created';

test('retry policy selects 5s, 30s, then 5m from RabbitMQ x-death history', () => {
  assert.equal(nextPatientProfileRetryStep(queue, undefined)?.suffix, '5s');
  assert.equal(nextPatientProfileRetryStep(queue, [{ queue: `${queue}.retry.5s`, count: 1 }])?.suffix, '30s');
  assert.equal(nextPatientProfileRetryStep(queue, [
    { queue: `${queue}.retry.5s`, count: 1 },
    { queue: `${queue}.retry.30s`, count: 1 },
  ])?.suffix, '5m');
});

test('retry policy stops after the 5m retry queue has expired', () => {
  assert.equal(nextPatientProfileRetryStep(queue, [
    { queue: `${queue}.retry.5s`, count: 1 },
    { queue: `${queue}.retry.30s`, count: 1 },
    { queue: `${queue}.retry.5m`, count: 1 },
  ]), undefined);
});

test('retry policy ignores deaths from other queues', () => {
  assert.equal(nextPatientProfileRetryStep(queue, [{ queue: 'some-other-queue.retry.5s', count: 1 }])?.suffix, '5s');
});
