import 'reflect-metadata';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { UnprocessableEntityException, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { SignJWT } from 'jose';
import type { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { NotificationChannelsController, NotificationPreferencesController, NotificationTemplatesController, NotificationsController } from '../src/notifications/notifications.controller';
import { NotificationsService } from '../src/notifications/notifications.service';

const signingKey = new TextEncoder().encode('local-test-only-secret-that-is-at-least-32-bytes');
const issuer = 'https://identity.test';
const audience = 'reminder-service';
const userA = '00000000-0000-4000-8000-000000000001';
const notificationId = '00000000-0000-4000-8000-000000000099';
let app: any;
let queries: Array<{ sql: string; args: unknown[] }>;
let activeChannels = [{ channel_id: '00000000-0000-4000-8000-000000000020', channel_code: 'IN_APP' }];

type Grant = { permission: string; scope: 'SELF' | 'ASSIGNED' | 'BRANCH' | 'GLOBAL' };

async function token(grants: Grant[] = [
  { permission: 'notification.read.self', scope: 'SELF' },
  { permission: 'notification.preference.manage.self', scope: 'SELF' },
]): Promise<string> {
  return new SignJWT({ grants }).setProtectedHeader({ alg: 'HS256' }).setIssuer(issuer)
    .setAudience(audience).setSubject(userA).setExpirationTime('5m').sign(signingKey);
}

beforeEach(async () => {
  queries = [];
  activeChannels = [{ channel_id: '00000000-0000-4000-8000-000000000020', channel_code: 'IN_APP' }];
  const manager = {
    query: async (sql: string, args: unknown[] = []) => {
      queries.push({ sql, args });
      if (sql.includes('FROM notification_channels WHERE is_active = TRUE')) return activeChannels;
      if (sql.includes('FROM notification_preferences p')) return [];
      return [];
    },
  };
  const dataSource = {
    query: async (sql: string, args: unknown[] = []) => {
      queries.push({ sql, args });
      if (sql.includes('COUNT(*)::int AS total FROM notifications')) return [{ total: 0 }];
      if (sql.includes('FROM notifications WHERE notification_id = $1')) return [];
      if (sql.includes('FROM notifications WHERE recipient_user_id')) return [];
      if (sql.includes('FROM notification_channels c')) return [];
      return [];
    },
    transaction: async (callback: (manager: any) => Promise<unknown>) => callback(manager),
  } as unknown as DataSource;
  const service = new NotificationsService(dataSource);
  const testingModule = await Test.createTestingModule({
    controllers: [NotificationsController, NotificationPreferencesController, NotificationChannelsController, NotificationTemplatesController],
    providers: [
      { provide: NotificationsService, useValue: service },
      { provide: ConfigService, useValue: { get: (key: string) => ({ REMINDER_JWT_ISSUER: issuer, REMINDER_JWT_AUDIENCE: audience, REMINDER_JWT_HS256_SECRET: Buffer.from(signingKey).toString('base64url') } as Record<string, string>)[key] } },
      { provide: JwtAuthGuard, useValue: new JwtAuthGuard({ get: (key: string) => ({ REMINDER_JWT_ISSUER: issuer, REMINDER_JWT_AUDIENCE: audience, REMINDER_JWT_HS256_SECRET: Buffer.from(signingKey).toString('base64url') } as Record<string, string>)[key] } as ConfigService) },
      { provide: PermissionsGuard, useValue: new PermissionsGuard(new Reflector()) },
    ],
  }).compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true,
    exceptionFactory: (errors) => {
      return new UnprocessableEntityException({ code: 'VALIDATION_FAILED', details: errors.flatMap((error) => Object.values(error.constraints ?? {})) });
    },
  }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.init();
});

afterEach(async () => { await app?.close(); });

test('returns 401 without bearer token', async () => {
  const response = await request(app.getHttpServer()).get('/api/v1/notifications');
  assert.equal(response.status, 401);
  assert.equal(response.body.code, 'UNAUTHENTICATED');
});

test('returns 403 when permission is missing', async () => {
  const response = await request(app.getHttpServer()).get('/api/v1/notifications').set('Authorization', `Bearer ${await token([])}`);
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'PERMISSION_DENIED');
});

test('scopes inbox queries to token subject and returns an empty page', async () => {
  const response = await request(app.getHttpServer()).get('/api/v1/notifications?page=0&pageSize=20')
    .set('Authorization', `Bearer ${await token()}`);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data.items, []);
  assert.equal(queries.some(({ sql, args }) => sql.includes('recipient_user_id = $1') && args[0] === userA), true);
});

test('returns 404 for another user’s or missing notification', async () => {
  const response = await request(app.getHttpServer()).get(`/api/v1/notifications/${notificationId}`)
    .set('Authorization', `Bearer ${await token()}`);
  assert.equal(response.status, 404);
  assert.equal(response.body.code, 'NOTIFICATION_NOT_FOUND');
  assert.equal(queries.some(({ sql, args }) => sql.includes('recipient_user_id = $2') && args[1] === userA), true);
});

test('rejects malformed notification identifiers with 400', async () => {
  const response = await request(app.getHttpServer()).get('/api/v1/notifications/not-a-uuid')
    .set('Authorization', `Bearer ${await token()}`);
  assert.equal(response.status, 400);
});

test('returns 422 when preference update selects a globally disabled channel', async () => {
  const response = await request(app.getHttpServer()).put('/api/v1/notification-preferences/me')
    .set('Authorization', `Bearer ${await token()}`).send({ preferences: [{ channelCode: 'EMAIL', isEnabled: true }] });
  assert.equal(response.status, 422);
  assert.equal(response.body.code, 'CHANNEL_UNAVAILABLE');
});

test('admin APIs require both permission and administrative data scope', async () => {
  const response = await request(app.getHttpServer()).get('/api/v1/admin/notification-channels')
    .set('Authorization', `Bearer ${await token([{ permission: 'channel.manage', scope: 'SELF' }])}`);
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'DATA_SCOPE_DENIED');
});
