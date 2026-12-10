import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import amqp, { ConfirmChannel } from 'amqplib';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { SignJWT } from 'jose';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';

const userId = randomUUID();
const patientId = randomUUID();
const appointmentId = randomUUID();
const eventId = randomUUID();
const correlationId = randomUUID();
const branchId = randomUUID();
const doctorId = randomUUID();
const signingKey = new TextEncoder().encode('local-rabbit-integration-secret-at-least-32-bytes');
const rabbitUrl = process.env.REMINDER_TEST_RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5673';
const rabbitManagementUrl = process.env.REMINDER_TEST_RABBITMQ_MANAGEMENT_URL ?? 'http://localhost:15673';
const rabbitManagementUser = process.env.REMINDER_TEST_RABBITMQ_USER ?? 'guest';
const rabbitManagementPassword = process.env.REMINDER_TEST_RABBITMQ_PASSWORD ?? 'guest';
let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
let dataSource: DataSource;
let connection: Awaited<ReturnType<typeof amqp.connect>> | undefined;
let publisher: ConfirmChannel | undefined;
let baseUrl: string;

async function waitFor(check: () => Promise<boolean>, description: string, timeoutMs = 12_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch { /* topology may still be starting */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.REMINDER_RABBITMQ_URL = rabbitUrl;
  process.env.REMINDER_RABBITMQ_ENABLED = 'true';
  process.env.REMINDER_WORKER_ENABLED = 'false';
  process.env.REMINDER_OFFSETS = '60s,30s';
  process.env.REMINDER_JWT_ISSUER = 'https://identity.messaging.integration.test';
  process.env.REMINDER_JWT_AUDIENCE = 'reminder-service';
  process.env.REMINDER_JWT_HS256_SECRET = Buffer.from(signingKey).toString('base64url');

  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  dataSource = app.get(DataSource);
  await dataSource.query(
    'INSERT INTO patient_account_links (patient_id, user_id) VALUES ($1, $2) ON CONFLICT (patient_id) DO UPDATE SET user_id = EXCLUDED.user_id',
    [patientId, userId],
  );
  assert.equal(app.get(ConfigService).get<string>('REMINDER_RABBITMQ_ENABLED'), 'true');

  connection = await amqp.connect(rabbitUrl);
  publisher = await connection.createConfirmChannel();
  await publisher.assertExchange('clinic.events', 'topic', { durable: true });
  await waitFor(async () => {
    const authorization = `Basic ${Buffer.from(`${rabbitManagementUser}:${rabbitManagementPassword}`).toString('base64')}`;
    const queue = await fetch(`${rabbitManagementUrl}/api/queues/%2F/q.reminder.appointment-created`, { headers: { authorization } });
    const exchange = await fetch(`${rabbitManagementUrl}/api/exchanges/%2F/clinic.realtime`, { headers: { authorization } });
    return queue.ok && exchange.ok;
  }, 'Reminder Service RabbitMQ queues and realtime exchange');
});

after(async () => {
  if (dataSource?.isInitialized) {
    await dataSource.query('DELETE FROM notifications WHERE source_event_id = $1', [eventId]);
    await dataSource.query('DELETE FROM reminder_jobs WHERE source_event_id = $1', [eventId]);
    await dataSource.query("DELETE FROM processed_events WHERE consumer_name = 'reminder-service' AND event_id = $1", [eventId]);
    await dataSource.query('DELETE FROM reminder_event_aggregate_versions WHERE aggregate_id = $1', [appointmentId]);
    await dataSource.query('DELETE FROM patient_account_links WHERE patient_id = $1', [patientId]);
  }
  await publisher?.close().catch(() => undefined);
  await connection?.close().catch(() => undefined);
  await app?.close();
});

test('RabbitMQ duplicate events persist once and reach the authorized SSE client and REST inbox', async () => {
  const token = await new SignJWT({
    grants: [
      { permission: 'realtime.patient.subscribe', scope: 'SELF' },
      { permission: 'queue.read.self', scope: 'SELF' },
      { permission: 'notification.read.self', scope: 'SELF' },
      { permission: 'appointment.read.self', scope: 'SELF' },
    ],
    patientId: userId,
  }).setProtectedHeader({ alg: 'HS256' })
    .setIssuer(process.env.REMINDER_JWT_ISSUER!)
    .setAudience(process.env.REMINDER_JWT_AUDIENCE!)
    .setSubject(userId).setExpirationTime('5m').sign(signingKey);

  const controller = new AbortController();
  const stream = await fetch(`${baseUrl}/api/v1/realtime/stream`, {
    headers: { accept: 'text/event-stream', authorization: `Bearer ${token}` },
    signal: controller.signal,
  });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /retry: 5000/);

  const startsAt = new Date(Date.now() + 5 * 60_000).toISOString();
  const event = {
    eventId, eventType: 'scheduling.appointment.created.v1', eventVersion: 1,
    occurredAt: new Date().toISOString(), producer: 'SCHEDULING_QUEUE_SERVICE', correlationId,
    aggregateId: appointmentId, aggregateVersion: 1,
    data: {
      appointmentId, patientId, doctorId, specialtyId: randomUUID(), branchId,
      startsAt, endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(),
      timezone: 'Asia/Ho_Chi_Minh', bookingSource: 'WEB', appointmentStatus: 'CONFIRMED',
      privateContact: 'must-not-appear-in-sse-or-logs',
    },
  };
  for (let index = 0; index < 3; index += 1) {
    publisher!.publish('clinic.events', event.eventType, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
      messageId: eventId,
      correlationId,
      headers: { 'x-event-id': eventId, 'x-correlation-id': correlationId },
    });
  }
  await publisher!.waitForConfirms();

  await waitFor(async () => {
    const rows = await dataSource.query('SELECT COUNT(*)::int AS count FROM notifications WHERE source_event_id = $1', [eventId]);
    return rows[0]?.count === 1;
  }, 'one persisted notification for three copies of the same event');
  const persisted = await dataSource.query('SELECT recipient_user_id FROM notifications WHERE source_event_id = $1', [eventId]);
  assert.equal(persisted[0]?.recipient_user_id, userId, 'notifications target the linked IAM account, not the patient profile');

  let eventFrame = '';
  await waitFor(async () => {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('SSE event timed out')), 4_000)),
    ]);
    eventFrame += new TextDecoder().decode(chunk.value);
    return eventFrame.includes('event: notification.created');
  }, 'notification.created SSE projection', 5_000);
  assert.match(eventFrame, /notification\.created/);
  assert.doesNotMatch(eventFrame, /must-not-appear-in-sse-or-logs/);

  const snapshot = await fetch(`${baseUrl}/api/v1/notifications`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(snapshot.status, 200);
  const body = await snapshot.json() as { data: { items: Array<{ notificationId: string; notificationType: string }> } };
  assert.equal(body.data.items.filter((item) => item.notificationType === 'APPOINTMENT_CONFIRMED').length, 1);

  const queueTicketId = randomUUID();
  const queueEventId = randomUUID();
  const queueEvent = {
    eventId: queueEventId, eventType: 'queue.ticket.reordered.v1', eventVersion: 1,
    occurredAt: new Date().toISOString(), producer: 'SCHEDULING_QUEUE_SERVICE', correlationId,
    aggregateId: queueTicketId, aggregateVersion: 1,
    data: {
      queueTicketId, patientId, doctorId, branchId, previousPosition: 3, newPosition: 2,
      reasonCode: 'REPRIORITIZE', actorUserId: randomUUID(), changedAt: new Date().toISOString(),
    },
  };
  publisher!.publish('clinic.events', queueEvent.eventType, Buffer.from(JSON.stringify(queueEvent)), {
    persistent: true, contentType: 'application/json', messageId: queueEventId, correlationId,
    headers: { 'x-event-id': queueEventId, 'x-correlation-id': correlationId },
  });
  await publisher!.waitForConfirms();
  let queueFrame = '';
  await waitFor(async () => {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Queue SSE event timed out')), 4_000)),
    ]);
    queueFrame += new TextDecoder().decode(chunk.value);
    return queueFrame.includes('event: queue.ticket.updated');
  }, 'queue.ticket.updated SSE projection', 5_000);
  assert.match(queueFrame, /"position":2/);
  assert.match(queueFrame, new RegExp(queueTicketId));

  publisher!.publish('clinic.events', 'scheduling.appointment.created.v1', Buffer.from('{"eventType":"scheduling.appointment.created.v1"}'), {
    persistent: true, contentType: 'application/json',
  });
  await publisher!.waitForConfirms();
  let rejectedMessage = false;
  await waitFor(async () => {
    const message = await publisher!.get('q.reminder.appointment-created.dlq', { noAck: false });
    if (!message) return false;
    assert.equal(message.properties.headers?.['x-reminder-rejection'], 'invalid_contract');
    publisher!.ack(message);
    rejectedMessage = true;
    return true;
  }, 'invalid event in the durable dead-letter queue', 5_000);
  assert.equal(rejectedMessage, true);

  await reader.cancel();
  controller.abort();
});
