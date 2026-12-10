import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PATIENT_PROFILE_DEAD_LETTER_EXCHANGE,
  PATIENT_PROFILE_PROCESSING_QUEUES,
  PATIENT_PROFILE_QUEUE,
  PATIENT_PROFILE_RETRY_STAGES,
} from '../src/patient-link/patient-profile-retry-policy';

const queue = 'q.identity.patient-profile-created';

test('broker retry topology applies 5s, 30s, and 5m delays in order', () => {
  assert.deepEqual(PATIENT_PROFILE_RETRY_STAGES.map(({ delayQueue, processingQueue, ttl }) => ({
    delayQueue,
    processingQueue,
    ttl,
  })), [
    { delayQueue: `${queue}.retry.5s`, processingQueue: `${queue}.retry-stage.1`, ttl: 5_000 },
    { delayQueue: `${queue}.retry.30s`, processingQueue: `${queue}.retry-stage.2`, ttl: 30_000 },
    { delayQueue: `${queue}.retry.5m`, processingQueue: `${queue}.retry-stage.3`, ttl: 300_000 },
  ]);
});

test('source and retry processors dead-letter to the next delay stage, then to the DLQ', () => {
  assert.deepEqual(PATIENT_PROFILE_PROCESSING_QUEUES.map(({ queue: name, deadLetterExchange, deadLetterRoutingKey }) => ({
    queue: name,
    deadLetterExchange,
    deadLetterRoutingKey,
  })), [
    { queue, deadLetterExchange: 'identity.retry', deadLetterRoutingKey: `${queue}.retry.5s` },
    { queue: `${queue}.retry-stage.1`, deadLetterExchange: 'identity.retry', deadLetterRoutingKey: `${queue}.retry.30s` },
    { queue: `${queue}.retry-stage.2`, deadLetterExchange: 'identity.retry', deadLetterRoutingKey: `${queue}.retry.5m` },
    { queue: `${queue}.retry-stage.3`, deadLetterExchange: PATIENT_PROFILE_DEAD_LETTER_EXCHANGE, deadLetterRoutingKey: queue },
  ]);
  assert.equal(PATIENT_PROFILE_QUEUE, queue);
});
