import assert from 'node:assert/strict';
import test from 'node:test';
import amqp, { type ChannelModel, type ConfirmChannel, type GetMessage } from 'amqplib';
import type { ConfigService } from '@nestjs/config';
import { PatientLinkRepository } from '../src/patient-link/patient-link.repository';
import { PatientProfileEventsConsumer } from '../src/patient-link/patient-profile-events.consumer';
import {
  PATIENT_PROFILE_DEAD_LETTER_EXCHANGE,
  PATIENT_PROFILE_PROCESSING_QUEUES,
  PATIENT_PROFILE_QUEUE,
  PATIENT_PROFILE_RETRY_EXCHANGE,
  PATIENT_PROFILE_RETRY_RETURN_EXCHANGE,
  PATIENT_PROFILE_RETRY_STAGES,
} from '../src/patient-link/patient-profile-retry-policy';

const brokerUrl = process.env.IDENTITY_RABBITMQ_URL;
const validEvent = {
  eventId: '11111111-1111-4111-8111-111111111111',
  eventType: 'consumer.patient.profile.created.v1',
  eventVersion: 1,
  occurredAt: '2026-01-01T00:00:00.000Z',
  producer: 'CONSUMER_SERVICE',
  correlationId: 'identity-topology-test',
  aggregateId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: 1,
  data: {
    patientId: '33333333-3333-4333-8333-333333333333',
    userId: '44444444-4444-4444-8444-444444444444',
    profileCreatedAt: '2026-01-01T00:00:00.000Z',
    profileStatus: 'ACTIVE',
  },
};

test('Identity retries transient failures through DLX stages and routes invalid events to the DLQ', { skip: !brokerUrl }, async () => {
  const config = {
    get: (key: string) => key === 'IDENTITY_RABBITMQ_URL' ? brokerUrl : key === 'IDENTITY_RABBITMQ_PREFETCH' ? '1' : undefined,
  } as ConfigService;
  let linkAttempts = 0;
  const links = {
    async link() {
      linkAttempts += 1;
      if (linkAttempts === 1) throw new Error('temporary database failure');
      return 'APPLIED' as const;
    },
  } as unknown as PatientLinkRepository;
  const consumer = new PatientProfileEventsConsumer(config, links);
  const internals = consumer as unknown as { connect(): Promise<void> };
  let observer: ChannelModel | undefined;
  let channel: ConfirmChannel | undefined;

  try {
    await internals.connect();
    observer = await amqp.connect(brokerUrl!);
    channel = await observer.createConfirmChannel();

    for (const exchange of [PATIENT_PROFILE_RETRY_EXCHANGE, PATIENT_PROFILE_RETRY_RETURN_EXCHANGE, PATIENT_PROFILE_DEAD_LETTER_EXCHANGE]) {
      await channel!.checkExchange(exchange);
    }

    for (const processing of PATIENT_PROFILE_PROCESSING_QUEUES) {
      await channel!.assertQueue(processing.queue, {
        durable: true,
        arguments: {
          'x-dead-letter-exchange': processing.deadLetterExchange,
          'x-dead-letter-routing-key': processing.deadLetterRoutingKey,
        },
      });
    }

    for (const stage of PATIENT_PROFILE_RETRY_STAGES) {
      await channel!.assertQueue(stage.delayQueue, {
        durable: true,
        arguments: {
          'x-message-ttl': stage.ttl,
          'x-dead-letter-exchange': PATIENT_PROFILE_RETRY_RETURN_EXCHANGE,
          'x-dead-letter-routing-key': stage.processingQueue,
        },
      });
    }

    const mainQueueMessageId = `identity-retry-${Date.now()}`;
    channel!.publish('clinic.events', 'consumer.patient.profile.created.v1', Buffer.from(JSON.stringify(validEvent)), {
      persistent: true,
      contentType: 'application/json',
      messageId: mainQueueMessageId,
    });
    await channel!.waitForConfirms();

    for (let attempt = 0; attempt < 140 && linkAttempts < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(linkAttempts, 2, 'a nacked source message should return through the 5s DLX retry queue');

    const deadLetterQueue = `${PATIENT_PROFILE_QUEUE}.dlq`;
    await channel!.checkQueue(deadLetterQueue);
    channel!.publish('clinic.events', 'consumer.patient.profile.created.v1', Buffer.from('{invalid-json'), {
      persistent: true,
      contentType: 'application/json',
      messageId: `identity-topology-${Date.now()}`,
    });
    await channel!.waitForConfirms();

    let deadLetter: GetMessage | false = false;
    for (let attempt = 0; attempt < 100 && !deadLetter; attempt += 1) {
      deadLetter = await channel!.get(deadLetterQueue, { noAck: true });
      if (!deadLetter) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(deadLetter, 'invalid event should reach the durable DLQ');
    assert.equal(deadLetter.content.toString('utf8'), '{invalid-json');
    assert.equal(deadLetter.properties.headers?.error_code, 'invalid_json');
  } finally {
    await channel?.close().catch(() => undefined);
    await observer?.close().catch(() => undefined);
    await consumer.onModuleDestroy();
  }
});
