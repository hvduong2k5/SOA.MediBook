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
import { OutboxPublisher as SchedulingOutboxPublisher } from '../../scheduling-service/src/events/outbox.publisher';
import {
  insertAppointment,
  minutesFromNow,
  startApp as startSchedulingApp,
  upsertQueuePolicy,
  type TestContext as SchedulingTestContext,
} from '../../scheduling-service/test/helpers';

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
    const requiredBindings = [
      ['q.notification.appointment-created', 'scheduling.appointment.created.v1'],
      ['q.notification.patient-checked-in', 'queue.patient.checked-in.v1'],
      ['q.notification.queue-ticket-reordered', 'queue.ticket.reordered.v1'],
    ];
    if (!queue.ok || !exchange.ok) return false;
    for (const [requiredQueue, routingKey] of requiredBindings) {
      const response = await fetch(
        `${rabbitManagementUrl}/api/bindings/%2F/e/clinic.events/q/${requiredQueue}`,
        { headers: { authorization } },
      );
      if (!response.ok) return false;
      const bindings = await response.json() as Array<{ routing_key: string }>;
      if (!bindings.some((binding) => binding.routing_key === routingKey)) {
        return false;
      }
    }
    return true;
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
    patientId,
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

test('Scheduling queue changes reach Reminder SSE and reconnect snapshots return matching position and wait time', {
  skip: !process.env.REMINDER_TEST_SCHEDULING_DB_URL,
}, async () => {
  const environmentKeys = [
    'SCHEDULING_DB_URL', 'JWT_SIGNING_KEY', 'JWT_VERIFICATION', 'JWT_ISSUER', 'JWT_AUDIENCE',
    'IDEMPOTENCY_ENCRYPTION_KEY', 'RABBITMQ_URL',
  ];
  const originalEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]));
  const schedulingSecret = Buffer.from(signingKey).toString('utf8');
  Object.assign(process.env, {
    SCHEDULING_DB_URL: process.env.REMINDER_TEST_SCHEDULING_DB_URL!,
    JWT_SIGNING_KEY: schedulingSecret,
    JWT_VERIFICATION: 'hs256',
    JWT_ISSUER: process.env.REMINDER_JWT_ISSUER!,
    JWT_AUDIENCE: process.env.REMINDER_JWT_AUDIENCE!,
    IDEMPOTENCY_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString('base64'),
    RABBITMQ_URL: rabbitUrl,
  });

  let scheduling: SchedulingTestContext | undefined;
  let streamController: AbortController | undefined;
  let streamReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let queueDoctorId: string | undefined;
  try {
    scheduling = await startSchedulingApp();
    await scheduling.app.listen(0, '127.0.0.1');
    const schedulingAddress = scheduling.app.getHttpServer().address() as AddressInfo;
    const schedulingUrl = `http://127.0.0.1:${schedulingAddress.port}`;
    await upsertQueuePolicy(scheduling.db, { averageMinutes: 12 });

    const queueBranchId = randomUUID();
    queueDoctorId = randomUUID();
    await dataSource.query(
      'INSERT INTO doctor_account_links (doctor_id, user_id) VALUES ($1, $2)',
      [queueDoctorId, randomUUID()],
    );
    const queuePatientId = randomUUID();
    const queueUserId = randomUUID();
    const deskToken = await signedToken({
      sub: randomUUID(),
      permissions: ['queue.checkin', 'queue.reprioritize'],
      branchIds: [queueBranchId],
    });
    const patientToken = await signedToken({
      sub: queueUserId,
      patientId: queuePatientId,
      permissions: ['queue.read.self'],
      grants: [
        { permission: 'realtime.patient.subscribe', scope: 'SELF' },
        { permission: 'queue.read.self', scope: 'SELF' },
      ],
    });

    const checkIn = async (minutesUntilAppointment: number): Promise<string> => {
      const { appointmentId } = await insertAppointment(scheduling!.db, {
        branchId: queueBranchId,
        doctorId: queueDoctorId,
        patientId: queuePatientId,
        startsAt: minutesFromNow(minutesUntilAppointment),
      });
      const response = await fetch(`${schedulingUrl}/api/v1/check-ins`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${deskToken}`,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ appointmentId }),
      });
      const responseText = await response.text();
      assert.equal(response.status, 201, responseText);
      const body = JSON.parse(responseText) as { data: { queueTicket: { queueTicketId: string } } };
      return body.data.queueTicket.queueTicketId;
    };

    const earlierTicketId = await checkIn(30);
    const reprioritizedTicketId = await checkIn(40);
    const outbox = scheduling.app.get(SchedulingOutboxPublisher, { strict: false });
    const initialEvents = await scheduling.db.query<{ event_id: string }>(
      `SELECT event_id FROM outbox_events
       WHERE routing_key = 'queue.patient.checked-in.v1' AND payload->'data'->>'patientId' = $1`,
      [queuePatientId],
    );
    assert.equal(initialEvents.rows.length, 2);
    const publishedCheckIns = await outbox.processBatch();
    assert.equal(publishedCheckIns.failed, 0, 'Scheduling check-in outbox events are routable to Reminder');
    assert.ok(publishedCheckIns.published >= initialEvents.rows.length);
    await waitFor(async () => {
      const rows = await dataSource.query(
        `SELECT COUNT(*)::int AS count FROM processed_events
         WHERE consumer_name = 'reminder-service' AND event_id = ANY($1::varchar[])`,
        [initialEvents.rows.map((row) => row.event_id)],
      );
      return rows[0]?.count === initialEvents.rows.length;
    }, 'Reminder to process the real Scheduling check-in events');

    const streamUrl = `${baseUrl}/api/v1/realtime/stream`;
    streamController = new AbortController();
    const stream = await fetch(streamUrl, {
      headers: { accept: 'text/event-stream', authorization: `Bearer ${patientToken}` },
      signal: streamController.signal,
    });
    assert.equal(stream.status, 200);
    streamReader = stream.body!.getReader();
    assert.match(new TextDecoder().decode((await streamReader.read()).value), /retry: 5000/);

    const reprioritize = await fetch(`${schedulingUrl}/api/v1/queue-tickets/${reprioritizedTicketId}/reprioritize`, {
      method: 'POST',
      headers: { authorization: `Bearer ${deskToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ priorityScore: 600, reason: 'integration test priority change' }),
    });
    const reprioritizeText = await reprioritize.text();
    assert.equal(reprioritize.status, 200, reprioritizeText);
    const reprioritizedBody = JSON.parse(reprioritizeText) as { data: { position: number } };
    assert.equal(reprioritizedBody.data.position, 1);

    const reorderedEvent = await scheduling.db.query<{ event_id: string }>(
      `SELECT event_id FROM outbox_events
       WHERE routing_key = 'queue.ticket.reordered.v1' AND payload->'data'->>'queueTicketId' = $1
       ORDER BY created_at DESC LIMIT 1`,
      [reprioritizedTicketId],
    );
    assert.ok(reorderedEvent.rows[0]?.event_id, 'Scheduling wrote the queue reorder to its transactional outbox');
    await outbox.processBatch();

    let receivedFrames = '';
    await waitFor(async () => {
      const chunk = await Promise.race([
        streamReader!.read(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Queue SSE event timed out')), 4_000)),
      ]);
      receivedFrames += new TextDecoder().decode(chunk.value);
      return receivedFrames.split(/\r?\n\r?\n/).some((frame) =>
        frame.includes('event: queue.ticket.updated') && frame.includes(reprioritizedTicketId));
    }, 'the real Scheduling queue reorder in the Reminder SSE stream', 8_000);
    const eventFrame = receivedFrames.split(/\r?\n\r?\n/).find((frame) =>
      frame.includes('event: queue.ticket.updated') && frame.includes(reprioritizedTicketId));
    const eventDataLine = eventFrame?.split(/\r?\n/).find((line) => line.startsWith('data: '));
    assert.ok(eventDataLine);
    const projection = JSON.parse(eventDataLine.slice('data: '.length)) as {
      data: { queueTicketId: string; position: number };
    };
    assert.equal(projection.data.queueTicketId, reprioritizedTicketId);
    assert.equal(projection.data.position, 1);

    await streamReader.cancel();
    streamController.abort();
    streamController = undefined;
    streamReader = undefined;

    const reconnectedController = new AbortController();
    const reconnected = await fetch(streamUrl, {
      headers: { accept: 'text/event-stream', authorization: `Bearer ${patientToken}` },
      signal: reconnectedController.signal,
    });
    assert.equal(reconnected.status, 200);
    const reconnectedReader = reconnected.body!.getReader();
    assert.match(new TextDecoder().decode((await reconnectedReader.read()).value), /retry: 5000/);

    const snapshot = await fetch(`${schedulingUrl}/api/v1/queue-tickets/me`, {
      headers: { authorization: `Bearer ${patientToken}` },
    });
    assert.equal(snapshot.status, 200);
    const snapshotBody = await snapshot.json() as {
      data: Array<{ queueTicketId: string; position: number | null; estimatedWaitMinutes: number | null }>;
    };
    assert.deepEqual(
      snapshotBody.data.map(({ queueTicketId, position, estimatedWaitMinutes }) => [queueTicketId, position, estimatedWaitMinutes])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      [[earlierTicketId, 2, 12], [reprioritizedTicketId, 1, 0]]
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    assert.equal(snapshotBody.data.find((item) => item.queueTicketId === reprioritizedTicketId)?.position, projection.data.position);

    await reconnectedReader.cancel();
    reconnectedController.abort();
  } finally {
    await streamReader?.cancel().catch(() => undefined);
    streamController?.abort();
    if (queueDoctorId) await dataSource.query('DELETE FROM doctor_account_links WHERE doctor_id = $1', [queueDoctorId]);
    await scheduling?.app.close();
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

async function signedToken(claims: Record<string, unknown>): Promise<string> {
  const { sub, ...payload } = claims;
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(process.env.REMINDER_JWT_ISSUER!)
    .setAudience(process.env.REMINDER_JWT_AUDIENCE!)
    .setSubject(String(sub ?? randomUUID()))
    .setExpirationTime('5m')
    .sign(signingKey);
}
