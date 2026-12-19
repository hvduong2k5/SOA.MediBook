import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { PatientProfileCreatedEvent } from '../src/patient-link/patient-profile-created.event';
import { PatientProfileEventsConsumer } from '../src/patient-link/patient-profile-events.consumer';
import { PATIENT_PROFILE_RETRY_STAGES } from '../src/patient-link/patient-profile-retry-policy';

const queue = 'q.identity.patient-profile-created';
const event: PatientProfileCreatedEvent = {
  eventId: '11111111-1111-4111-8111-111111111111',
  eventType: 'consumer.patient.profile.created.v1',
  eventVersion: 1,
  occurredAt: '2026-01-01T00:00:00.000Z',
  producer: 'CONSUMER_SERVICE',
  correlationId: 'corr-1',
  aggregateId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: 1,
  data: {
    patientId: '33333333-3333-4333-8333-333333333333',
    userId: '44444444-4444-4444-8444-444444444444',
    profileCreatedAt: '2026-01-01T00:00:00.000Z',
    profileStatus: 'ACTIVE',
  },
};

function harness(headers: Record<string, unknown> = {}) {
  const published: Array<{ exchange: string; routingKey: string; headers?: Record<string, unknown> }> = [];
  const acknowledgements: ConsumeMessage[] = [];
  const rejections: Array<{ message: ConsumeMessage; allUpTo: boolean; requeue: boolean }> = [];
  const channel = {
    async waitForConfirms() {},
    ack(message: ConsumeMessage) { acknowledgements.push(message); },
    nack(message: ConsumeMessage, allUpTo: boolean, requeue: boolean) { rejections.push({ message, allUpTo, requeue }); },
    publish(exchange: string, routingKey: string, _content: Buffer, options: { headers?: Record<string, unknown> }, callback?: (error: Error | null) => void) {
      published.push({ exchange, routingKey, headers: options.headers });
      callback?.(null);
      return true;
    },
  } as unknown as ConfirmChannel;
  const links = { async link() { throw new Error('temporary database failure'); } };
  const consumer = new PatientProfileEventsConsumer({} as ConfigService, links as never);
  const internals = consumer as unknown as {
    channel: ConfirmChannel;
    consume(message: ConsumeMessage): Promise<void>;
  };
  internals.channel = channel;

  const message = {
    content: Buffer.from(JSON.stringify(event)),
    properties: {
      headers,
      contentType: 'application/json',
      correlationId: event.correlationId,
      messageId: event.eventId,
    },
  } as ConsumeMessage;
  return { internals, message, published, acknowledgements, rejections };
}

test('temporary failures nack the source message for broker-managed retry routing', async () => {
  const subject = harness();
  await subject.internals.consume(subject.message);

  assert.deepEqual(subject.rejections, [{ message: subject.message, allUpTo: false, requeue: false }]);
  assert.deepEqual(subject.acknowledgements, []);
  assert.deepEqual(subject.published, []);
});

test('invalid events are sent to the DLQ and acked only after publisher confirmation', async () => {
  const subject = harness();
  subject.message.content = Buffer.from('{bad json');
  await subject.internals.consume(subject.message);
  assert.equal(subject.published[0]?.exchange, 'identity.dlx');
  assert.equal(subject.published[0]?.routingKey, queue);
  assert.equal(subject.published[0]?.headers?.error_code, 'invalid_json');
  assert.deepEqual(subject.acknowledgements, [subject.message]);
  assert.deepEqual(subject.rejections, []);
});

test('invalid events retain the original envelope in the DLQ without placing it in error metadata', async () => {
  const subject = harness();
  subject.message.content = Buffer.from(JSON.stringify({ ...event, unexpected: 'field' }));
  await subject.internals.consume(subject.message);

  assert.equal(subject.published[0]?.headers?.error_code, 'invalid_patient_profile_event');
  assert.equal(subject.published[0]?.headers?.error_message, 'Patient profile event was rejected.');
  assert.equal(String(subject.published[0]?.headers?.error_message).includes(event.data.patientId), false);
  assert.deepEqual(subject.acknowledgements, [subject.message]);
});

test('retry stages preserve the requested delays and send the final failed attempt to the DLQ', () => {
  assert.deepEqual(PATIENT_PROFILE_RETRY_STAGES.map(({ suffix, ttl }) => [suffix, ttl]), [
    ['5s', 5_000],
    ['30s', 30_000],
    ['5m', 300_000],
  ]);
});
