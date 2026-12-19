import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { UnprocessableEntityException, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { SignJWT } from 'jose';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';

const userId = randomUUID();
const channelCode = `IT_${randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase()}`;
const signingKey = new TextEncoder().encode('local-integration-only-secret-at-least-32-bytes');
let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
let dataSource: DataSource;
let channelId: string | undefined;
let authToken = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.REMINDER_JWT_ISSUER = 'https://identity.integration.test';
  process.env.REMINDER_JWT_AUDIENCE = 'reminder-service';
  process.env.REMINDER_JWT_HS256_SECRET = Buffer.from(signingKey).toString('base64url');
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true,
    exceptionFactory: (errors) => {
      return new UnprocessableEntityException({ code: 'VALIDATION_FAILED', details: errors.flatMap((error) => Object.values(error.constraints ?? {})) });
    },
  }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.listen(0, '127.0.0.1');
  dataSource = app.get(DataSource);
  authToken = await new SignJWT({ grants: [
    { permission: 'notification.read.self', scope: 'SELF' },
    { permission: 'notification.preference.manage.self', scope: 'SELF' },
    { permission: 'channel.manage', scope: 'GLOBAL' },
    { permission: 'template.manage', scope: 'GLOBAL' },
  ] })
    .setProtectedHeader({ alg: 'HS256' }).setIssuer(process.env.REMINDER_JWT_ISSUER!).setAudience(process.env.REMINDER_JWT_AUDIENCE!)
    .setSubject(userId).setExpirationTime('5m').sign(signingKey);
});

after(async () => {
  if (dataSource?.isInitialized) {
    await dataSource.transaction(async (manager) => {
      await manager.query('DELETE FROM notification_audit_logs WHERE actor_user_id = $1', [userId]);
      await manager.query('DELETE FROM idempotency_records WHERE principal_id = $1', [userId]);
      await manager.query('DELETE FROM notifications WHERE recipient_user_id = $1', [userId]);
      await manager.query('DELETE FROM notification_preferences WHERE user_id = $1', [userId]);
      await manager.query('DELETE FROM opt_outs WHERE user_id = $1', [userId]);
      if (channelId) {
        await manager.query('DELETE FROM notification_templates WHERE channel_id = $1', [channelId]);
        await manager.query('DELETE FROM notification_channels WHERE channel_id = $1', [channelId]);
      }
    });
  }
  await app?.close();
});

test('PostgreSQL-backed Group 2 operations, idempotency, versioning and audit', async () => {
  const server = app!.getHttpServer();
  const auth = { Authorization: `Bearer ${authToken}` };
  const preferencesPath = '/api/v1/notification-preferences/me';

  const absent = await request(server).get(preferencesPath).set(auth).expect(200);
  assert.deepEqual(absent.body.data, []);

  const createdChannel = await request(server).post('/api/v1/admin/notification-channels').set(auth)
    .set('Idempotency-Key', `${channelCode}-create`).send({ channelCode, displayName: 'Integration channel', isActive: true, configuration: {} }).expect(201);
  channelId = createdChannel.body.data.notificationChannelId;
  assert.equal(createdChannel.body.data.secretConfigured, false);
  assert.equal('secretReference' in createdChannel.body.data, false);

  const replay = await request(server).post('/api/v1/admin/notification-channels').set(auth)
    .set('Idempotency-Key', `${channelCode}-create`).send({ channelCode, displayName: 'Integration channel', isActive: true, configuration: {} }).expect(201);
  assert.equal(replay.body.data.notificationChannelId, channelId);
  const changedReplay = await request(server).post('/api/v1/admin/notification-channels').set(auth)
    .set('Idempotency-Key', `${channelCode}-create`).send({ channelCode, displayName: 'Changed payload', isActive: true, configuration: {} }).expect(409);
  assert.equal(changedReplay.body.code, 'IDEMPOTENCY_KEY_REUSED');
  await request(server).post('/api/v1/admin/notification-channels').set(auth)
    .set('Idempotency-Key', `${channelCode}-duplicate`).send({ channelCode, displayName: 'Duplicate channel' }).expect(409);
  const updatedChannel = await request(server).patch(`/api/v1/admin/notification-channels/${channelId}`).set(auth)
    .send({ displayName: 'Updated integration channel' }).expect(200);
  assert.equal(updatedChannel.body.data.displayName, 'Updated integration channel');

  const optedOut = await request(server).put(preferencesPath).set(auth).send({ preferences: [{ channelCode, isEnabled: false }] }).expect(200);
  assert.equal(optedOut.body.data.find((item: any) => item.channelCode === channelCode).isEnabled, false);
  const reenabled = await request(server).put(preferencesPath).set(auth).send({ preferences: [{ channelCode, isEnabled: true }] }).expect(200);
  assert.equal(reenabled.body.data.find((item: any) => item.channelCode === channelCode).isEnabled, true);

  const templateInput = { notificationChannelId: channelId, templateCode: `IT_${channelCode}`, locale: 'vi-VN', subjectTemplate: null, bodyTemplate: 'Lịch hẹn {{appointmentDate}}' };
  const templateOne = await request(server).post('/api/v1/admin/notification-templates').set(auth)
    .set('Idempotency-Key', `${channelCode}-template-1`).send(templateInput).expect(201);
  const templateTwo = await request(server).post('/api/v1/admin/notification-templates').set(auth)
    .set('Idempotency-Key', `${channelCode}-template-2`).send(templateInput).expect(201);
  assert.equal(templateOne.body.data.version, 1);
  assert.equal(templateTwo.body.data.version, 2);
  const oldVersion = await request(server).get(`/api/v1/admin/notification-templates/${templateOne.body.data.notificationTemplateId}`).set(auth).expect(200);
  assert.equal(oldVersion.body.data.isActive, false);
  assert.equal(templateTwo.body.data.isActive, true);
  const deactivatedTemplate = await request(server).patch(`/api/v1/admin/notification-templates/${templateTwo.body.data.notificationTemplateId}`).set(auth)
    .send({ isActive: false }).expect(200);
  assert.equal(deactivatedTemplate.body.data.isActive, false);
  const reactivatedTemplate = await request(server).patch(`/api/v1/admin/notification-templates/${templateTwo.body.data.notificationTemplateId}`).set(auth)
    .send({ isActive: true }).expect(200);
  assert.equal(reactivatedTemplate.body.data.isActive, true);

  const invalidTemplate = await request(server).post('/api/v1/admin/notification-templates').set(auth)
    .set('Idempotency-Key', `${channelCode}-template-invalid`).send({ ...templateInput, templateCode: `BAD_${channelCode}`, bodyTemplate: 'Diagnosis: {{diagnosis}}' }).expect(422);
  assert.equal(invalidTemplate.body.code, 'TEMPLATE_PLACEHOLDER_NOT_ALLOWED');

  const audits = await dataSource.query('SELECT COUNT(*)::int AS total FROM notification_audit_logs WHERE actor_user_id = $1', [userId]);
  assert.ok(audits[0].total >= 5);

  const firstNotification = await dataSource.query(`INSERT INTO notifications
    (recipient_user_id, notification_type, title, body, payload, status)
    VALUES ($1, 'APPOINTMENT_REMINDER', 'Lịch hẹn', 'Bạn có lịch khám sắp tới.', $2::jsonb, 'SENT')
    RETURNING notification_id`, [userId, JSON.stringify({ deepLink: '/appointments/demo', email: 'private@example.test', diagnosis: 'must-not-leak' })]);
  const inbox = await request(server).get('/api/v1/notifications').set(auth).expect(200);
  assert.equal(inbox.body.data.items.length, 1);
  assert.equal(inbox.body.data.items[0].deepLink, '/appointments/demo');
  assert.ok(!JSON.stringify(inbox.body).includes('private@example.test'));
  assert.ok(!JSON.stringify(inbox.body).includes('must-not-leak'));
  const firstRead = await request(server).post(`/api/v1/notifications/${firstNotification[0].notification_id}/read`).set(auth);
  assert.equal(firstRead.status, 200, JSON.stringify(firstRead.body));
  const repeatedRead = await request(server).post(`/api/v1/notifications/${firstNotification[0].notification_id}/read`).set(auth);
  assert.equal(repeatedRead.status, 200, JSON.stringify(repeatedRead.body));
  assert.equal(firstRead.body.data.readAt, repeatedRead.body.data.readAt);

  await dataSource.query(`INSERT INTO notifications (recipient_user_id, notification_type, title, body, status)
    VALUES ($1, 'APPOINTMENT_UPDATED', 'Lịch hẹn đã đổi', 'Vui lòng kiểm tra.', 'SENT')`, [userId]);
  const allReadOnce = await request(server).post('/api/v1/notifications/read-all').set(auth).expect(200);
  const allReadTwice = await request(server).post('/api/v1/notifications/read-all').set(auth).expect(200);
  assert.equal(allReadOnce.body.data.updatedCount, 1);
  assert.equal(allReadTwice.body.data.updatedCount, 0);
});
