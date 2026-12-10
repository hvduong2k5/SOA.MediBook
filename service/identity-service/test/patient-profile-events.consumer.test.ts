import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { PatientProfileCreatedEvent } from '../src/patient-link/patient-profile-created.event';
import { PatientProfileEventsConsumer } from '../src/patient-link/patient-profile-events.consumer';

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
  const sentToQueue: Array<{ queue: string; headers?: Record<string, unknown> }> = [];
  const published: Array<{ exchange: string; routingKey: string; headers?: Record<string, unknown> }> = [];
  const acknowledgements: ConsumeMessage[] = [];
  const channel = {
    sendToQueue(target: string, _content: Buffer, options: { headers?: Record<string, unknown> }) {
      sentToQueue.push({ queue: target, headers: options.headers });
      return true;
    },
    async waitForConfirms() {},
    ack(message: ConsumeMessage) { acknowledgements.push(message); },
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
  return { internals, message, sentToQueue, published, acknowledgements };
}

test('temporary failures route to the next durable retry queue and ack after confirm', async () => {
  const first = harness();
  await first.internals.consume(first.message);
  assert.equal(first.sentToQueue[0]?.queue, `${queue}.retry.5s`);
  assert.equal(first.sentToQueue[0]?.headers?.['x-identity-original-routing-key'], event.eventType);
  assert.deepEqual(first.acknowledgements, [first.message]);

  const second = harness({ 'x-death': [{ queue: `${queue}.retry.5s`, count: 1 }] });
  await second.internals.consume(second.message);
  assert.equal(second.sentToQueue[0]?.queue, `${queue}.retry.30s`);

  const third = harness({ 'x-death': [
    { queue: `${queue}.retry.5s`, count: 1 },
    { queue: `${queue}.retry.30s`, count: 1 },
  ] });
  await third.internals.consume(third.message);
  assert.equal(third.sentToQueue[0]?.queue, `${queue}.retry.5m`);
});

test('temporary failures after the 5m retry are routed to the DLQ', async () => {
  const subject = harness({ 'x-death': [
    { queue: `${queue}.retry.5s`, count: 1 },
    { queue: `${queue}.retry.30s`, count: 1 },
    { queue: `${queue}.retry.5m`, count: 1 },
  ] });

  await subject.internals.consume(subject.message);

  assert.equal(subject.published[0]?.exchange, 'identity.dlx');
  assert.equal(subject.published[0]?.routingKey, queue);
  assert.equal(subject.published[0]?.headers?.error_code, 'retry_limit_exceeded');
  assert.deepEqual(subject.acknowledgements, [subject.message]);
});
