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
import { NotificationAuditLogsController, NotificationDeliveryLogsController, ReminderJobsController } from '../src/notifications/monitoring.controller';
import { MonitoringService } from '../src/notifications/monitoring.service';

const signingKey = new TextEncoder().encode('local-monitoring-test-secret-at-least-32-bytes');
const issuer = 'https://identity.monitoring.test';
const audience = 'reminder-service';
const userId = '00000000-0000-4000-8000-000000000001';
const jobId = '00000000-0000-4000-8000-000000000002';
let app: any;
let queries: Array<{ sql: string; args: unknown[] }>;
let jobExists = false;

async function token(grants: Array<{ permission: string; scope: string }>): Promise<string> {
  return new SignJWT({ grants }).setProtectedHeader({ alg: 'HS256' }).setIssuer(issuer)
    .setAudience(audience).setSubject(userId).setExpirationTime('5m').sign(signingKey);
}

beforeEach(async () => {
  queries = [];
  jobExists = false;
  const dataSource = {
    query: async (sql: string, args: unknown[] = []) => {
      queries.push({ sql, args });
      if (sql.startsWith('SELECT 1 FROM reminder_jobs')) return jobExists ? [{ '?column?': 1 }] : [];
      if (sql.includes('COUNT(*)::int AS total')) return [{ total: 0 }];
      return [];
    },
  } as unknown as DataSource;
  const service = new MonitoringService(dataSource);
  const config = { get: (key: string) => ({
    REMINDER_JWT_ISSUER: issuer,
    REMINDER_JWT_AUDIENCE: audience,
    REMINDER_JWT_HS256_SECRET: Buffer.from(signingKey).toString('base64url'),
  } as Record<string, string>)[key] } as ConfigService;
  const testingModule = await Test.createTestingModule({
    controllers: [ReminderJobsController, NotificationDeliveryLogsController, NotificationAuditLogsController],
    providers: [
      { provide: MonitoringService, useValue: service },
      { provide: ConfigService, useValue: config },
      { provide: JwtAuthGuard, useValue: new JwtAuthGuard(config) },
      { provide: PermissionsGuard, useValue: new PermissionsGuard(new Reflector()) },
    ],
  }).compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true,
    exceptionFactory: (errors) => new UnprocessableEntityException({ code: 'VALIDATION_FAILED', details: errors.flatMap((error) => Object.values(error.constraints ?? {})) }),
  }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  await app.init();
});

afterEach(async () => { await app?.close(); });

test('monitoring endpoints reject missing identity and missing GLOBAL scope', async () => {
  const unauthenticated = await request(app.getHttpServer()).get('/api/v1/admin/reminder/jobs');
  assert.equal(unauthenticated.status, 401);
  const underscoped = await request(app.getHttpServer()).get('/api/v1/admin/reminder/jobs')
    .set('Authorization', `Bearer ${await token([{ permission: 'reminder.monitor.read', scope: 'SELF' }])}`);
  assert.equal(underscoped.status, 403);
  assert.equal(underscoped.body.code, 'DATA_SCOPE_DENIED');
});

test('monitoring collections return empty pages and reject malformed filters', async () => {
  const authorization = `Bearer ${await token([
    { permission: 'reminder.monitor.read', scope: 'GLOBAL' },
    { permission: 'notification.audit.read', scope: 'GLOBAL' },
  ])}`;
  for (const path of ['/api/v1/admin/reminder/jobs', '/api/v1/admin/notification-delivery-logs', '/api/v1/admin/notification-audit-logs']) {
    const response = await request(app.getHttpServer()).get(path).set('Authorization', authorization);
    assert.equal(response.status, 200, path);
    assert.deepEqual(response.body.data.items, [], path);
    assert.equal(response.body.data.total, 0, path);
  }
  const malformed = await request(app.getHttpServer()).get('/api/v1/admin/reminder/jobs?status=UNKNOWN').set('Authorization', authorization);
  assert.equal(malformed.status, 422);
  assert.equal(malformed.body.code, 'VALIDATION_FAILED');
  const invalidRange = await request(app.getHttpServer()).get('/api/v1/admin/reminder/jobs?scheduledFrom=2026-12-10T12:00:00Z&scheduledTo=2026-12-10T11:00:00Z')
    .set('Authorization', authorization);
  assert.equal(invalidRange.status, 400);
  assert.equal(invalidRange.body.code, 'INVALID_DATE_RANGE');
});

test('attempt history returns 404 for an unknown reminder job and validates UUID path', async () => {
  const authorization = `Bearer ${await token([{ permission: 'reminder.monitor.read', scope: 'GLOBAL' }])}`;
  const missing = await request(app.getHttpServer()).get(`/api/v1/admin/reminder/jobs/${jobId}/attempts`).set('Authorization', authorization);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'REMINDER_JOB_NOT_FOUND');
  const malformed = await request(app.getHttpServer()).get('/api/v1/admin/reminder/jobs/not-a-uuid/attempts').set('Authorization', authorization);
  assert.equal(malformed.status, 400);
});

test('queries use parameterized filters and audit responses never include free-form metadata', async () => {
  const authorization = `Bearer ${await token([{ permission: 'notification.audit.read', scope: 'GLOBAL' }])}`;
  const response = await request(app.getHttpServer()).get('/api/v1/admin/notification-audit-logs?actionCode=NOTIFICATION_READ')
    .set('Authorization', authorization);
  assert.equal(response.status, 200);
  const countQuery = queries.find(({ sql }) => sql.includes('COUNT(*)::int AS total FROM notification_audit_logs'));
  assert.ok(countQuery?.sql.includes('audit.action_code = $1'));
  assert.deepEqual(countQuery?.args, ['NOTIFICATION_READ']);
  assert.equal(response.body.data.items.some((row: Record<string, unknown>) => 'metadata' in row), false);
});
