import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { SignJWT } from 'jose';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { RealtimeStreamRegistry } from '../src/realtime/realtime-stream.registry';

const userId = randomUUID();
const signingKey = new TextEncoder().encode('local-realtime-integration-secret-at-least-32-bytes');
const sourceEventId = `sse-test-${randomUUID()}`;
let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
let dataSource: DataSource;
let notificationId: string;
let missedNotificationId: string | undefined;
let baseUrl: string;

async function token(permissions: string[], sub = userId, patientId = userId): Promise<string> {
  const grants = permissions.map((permission) => ({ permission, scope: 'SELF' }));
  return new SignJWT({ grants, patientId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(process.env.REMINDER_JWT_ISSUER!)
    .setAudience(process.env.REMINDER_JWT_AUDIENCE!)
    .setSubject(sub)
    .setExpirationTime('5m')
    .sign(signingKey);
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.REMINDER_RABBITMQ_ENABLED = 'false';
  process.env.REMINDER_WORKER_ENABLED = 'false';
  process.env.REMINDER_SSE_MAX_PER_USER = '1';
  process.env.REMINDER_JWT_ISSUER = 'https://identity.realtime.integration.test';
  process.env.REMINDER_JWT_AUDIENCE = 'reminder-service';
  process.env.REMINDER_JWT_HS256_SECRET = Buffer.from(signingKey).toString('base64url');
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  dataSource = app.get(DataSource);
  const channels = await dataSource.query("SELECT channel_id FROM notification_channels WHERE channel_code = 'IN_APP' AND is_active = TRUE");
  assert.ok(channels.length, 'the reminder baseline migration must seed an active IN_APP channel');
  const inserted = await dataSource.query(
    `INSERT INTO notifications (recipient_user_id, notification_type, title, body, payload, source_event_id, status, sent_at)
     VALUES ($1, 'APPOINTMENT_CONFIRMED', 'Appointment confirmed', 'Your appointment was confirmed.', $2::jsonb, $3, 'SENT', now())
     RETURNING notification_id`,
    [userId, JSON.stringify({ deepLink: '/appointments/demo', contact: 'private-contact-should-not-be-in-sse' }), sourceEventId],
  );
  notificationId = inserted[0].notification_id;
});

after(async () => {
  if (dataSource?.isInitialized) {
    await dataSource.query('DELETE FROM notifications WHERE notification_id = ANY($1::uuid[])', [[notificationId, missedNotificationId].filter(Boolean)]);
  }
  await app?.close();
});

test('SSE auth, scope, rate limit, retry hint, projection privacy, and REST snapshot', async () => {
  const streamUrl = `${baseUrl}/api/v1/realtime/stream`;
  const accept = { accept: 'text/event-stream' };
  const unauthenticated = await fetch(streamUrl, { headers: accept });
  assert.equal(unauthenticated.status, 401);

  const noScopeToken = await token(['notification.read.self']);
  const forbidden = await fetch(streamUrl, { headers: { ...accept, authorization: `Bearer ${noScopeToken}` } });
  assert.equal(forbidden.status, 403);

  const authToken = await token(['realtime.patient.subscribe', 'notification.read.self', 'appointment.read.self']);
  const queryRejected = await fetch(`${streamUrl}?patientId=${userId}`, {
    headers: { ...accept, authorization: `Bearer ${authToken}` },
  });
  assert.equal(queryRejected.status, 400);

  const controller = new AbortController();
  const stream = await fetch(streamUrl, {
    headers: { ...accept, authorization: `Bearer ${authToken}` },
    signal: controller.signal,
  });
  assert.equal(stream.status, 200);
  assert.equal(stream.headers.get('x-accel-buffering'), 'no');
  assert.match(stream.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = stream.body!.getReader();
  const retryFrame = await reader.read();
  assert.match(new TextDecoder().decode(retryFrame.value), /retry: 5000/);

  const limited = await fetch(streamUrl, {
    headers: { ...accept, authorization: `Bearer ${authToken}` },
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');

  const registry = app!.get(RealtimeStreamRegistry);
  registry.broadcast({
    eventId: notificationId,
    occurredAt: new Date().toISOString(),
    name: 'notification.created',
    audience: { userId },
    data: { notificationId, notificationType: 'APPOINTMENT_CONFIRMED', sourceEventId },
  });
  const deliveredFrame = await reader.read();
  const frameText = new TextDecoder().decode(deliveredFrame.value);
  assert.match(frameText, /event: notification\.created/);
  assert.match(frameText, new RegExp(notificationId));
  assert.doesNotMatch(frameText, /private-contact-should-not-be-in-sse/);

  const snapshot = await fetch(`${baseUrl}/api/v1/notifications`, {
    headers: { authorization: `Bearer ${authToken}` },
  });
  assert.equal(snapshot.status, 200);
  const snapshotBody = await snapshot.json() as { data: { items: Array<{ notificationId: string }> } };
  assert.ok(snapshotBody.data.items.some((item) => item.notificationId === notificationId));

  await reader.cancel();
  controller.abort();
});

test('reconnecting SSE clients recover events missed while disconnected from the REST inbox snapshot', async () => {
  const streamUrl = `${baseUrl}/api/v1/realtime/stream`;
  const authToken = await token(['realtime.patient.subscribe', 'notification.read.self', 'appointment.read.self']);
  const accept = { accept: 'text/event-stream', authorization: `Bearer ${authToken}` };

  const firstController = new AbortController();
  const firstStream = await fetch(streamUrl, { headers: accept, signal: firstController.signal });
  assert.equal(firstStream.status, 200);
  const firstReader = firstStream.body!.getReader();
  assert.match(new TextDecoder().decode((await firstReader.read()).value), /retry: 5000/);
  await firstReader.cancel();
  firstController.abort();

  const sourceEvent = `sse-missed-${randomUUID()}`;
  const inserted = await dataSource.query(
    `INSERT INTO notifications (recipient_user_id, notification_type, title, body, payload, source_event_id, status, sent_at)
     VALUES ($1, 'APPOINTMENT_RESCHEDULED', 'Appointment changed', 'Your appointment time changed.', $2::jsonb, $3, 'SENT', now())
     RETURNING notification_id`,
    [userId, JSON.stringify({ deepLink: '/appointments/demo' }), sourceEvent],
  );
  missedNotificationId = inserted[0].notification_id;

  const reconnectController = new AbortController();
  const reconnectedStream = await fetch(streamUrl, { headers: accept, signal: reconnectController.signal });
  assert.equal(reconnectedStream.status, 200);
  const reconnectReader = reconnectedStream.body!.getReader();
  assert.match(new TextDecoder().decode((await reconnectReader.read()).value), /retry: 5000/);

  const snapshot = await fetch(`${baseUrl}/api/v1/notifications`, {
    headers: { authorization: `Bearer ${authToken}` },
  });
  assert.equal(snapshot.status, 200);
  const snapshotBody = await snapshot.json() as { data: { items: Array<{ notificationId: string }> } };
  assert.ok(snapshotBody.data.items.some((item) => item.notificationId === missedNotificationId));

  await reconnectReader.cancel();
  reconnectController.abort();
});
