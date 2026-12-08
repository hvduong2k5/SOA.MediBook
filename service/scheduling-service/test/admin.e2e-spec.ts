/*
 * E2E tests for issue #31: booking/queue policy and scheduling audit log admin API.
 *
 * Run ONLY against an empty, disposable database: the tests apply scheduling_queue.sql,
 * reset the DEFAULT policies and delete policy rows to exercise 404.
 * Required environment: SCHEDULING_DB_URL, JWT_SIGNING_KEY (other settings come from config.json).
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import * as jwt from 'jsonwebtoken';
import { join } from 'path';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { APP_CONFIG, AppConfig } from '../src/config';
import { DatabaseService } from '../src/db/database.service';
import { signingKey } from './helpers';

const BOOKING = '/api/v1/admin/booking-policy';
const QUEUE = '/api/v1/admin/queue-policy';
const AUDIT = '/api/v1/admin/scheduling-audit-logs';
const ALL_PERMISSIONS = ['booking_policy.manage', 'queue.policy.manage', 'scheduling.audit.read'];

// Seed-equivalent DEFAULT values (seeds/scheduling_seed.sql), restored before each group.
const BOOKING_SEED = {
  maxAdvanceBookingDays: 30,
  maxAdvanceCheckinDays: 7,
  minAdvanceBookingDays: 0,
  cancellationWindowMinutes: 15,
  noShowThresholdMinutes: 15,
  allowOnlineCancellation: true,
  allowOnlineReschedule: true,
  defaultSlotDurationMinutes: 15,
  defaultSlotCapacity: 1,
};
const QUEUE_SEED = {
  onTimePriorityScore: 300,
  latePriorityScore: 200,
  walkInPriorityScore: 100,
  gracePeriodMinutes: 15,
  averageConsultationMinutes: 10,
};

async function createApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

describe('Scheduling admin API (#31)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let config: AppConfig;
  const adminId = randomUUID();

  const token = (permissions: string[], sub: string = adminId): string =>
    jwt.sign({ sub, roles: ['ADMIN'], permissions }, signingKey(config), {
      algorithm: 'HS256',
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
      expiresIn: '5m',
    });
  const admin = (): string => `Bearer ${token(ALL_PERMISSIONS)}`;

  async function resetPolicies(): Promise<void> {
    await db.query(
      `INSERT INTO booking_policies (policy_name, policy_type, max_advance_booking_days, max_advance_checkin_days,
         min_advance_booking_days, cancellation_window_minutes, no_show_threshold_minutes, allow_online_cancellation,
         allow_online_reschedule, default_slot_duration_minutes, default_slot_capacity)
       VALUES ('DEFAULT', 'BOOKING', 30, 7, 0, 15, 15, TRUE, TRUE, 15, 1)
       ON CONFLICT (policy_name) DO UPDATE SET max_advance_booking_days = 30, max_advance_checkin_days = 7,
         min_advance_booking_days = 0, cancellation_window_minutes = 15, no_show_threshold_minutes = 15,
         allow_online_cancellation = TRUE, allow_online_reschedule = TRUE, default_slot_duration_minutes = 15,
         default_slot_capacity = 1`,
    );
    await db.query(
      `INSERT INTO queue_policies (policy_name, on_time_priority_score, late_priority_score, walk_in_priority_score,
         grace_period_minutes, average_consultation_minutes)
       VALUES ('DEFAULT', 300, 200, 100, 15, 10)
       ON CONFLICT (policy_name) DO UPDATE SET on_time_priority_score = 300, late_priority_score = 200,
         walk_in_priority_score = 100, grace_period_minutes = 15, average_consultation_minutes = 10`,
    );
  }

  async function auditRowsFor(action: string): Promise<{ actor_user_id: string; resource_id: string; detail: any }[]> {
    const r = await db.query(
      `SELECT actor_user_id, resource_id, detail FROM scheduling_audit_logs
       WHERE action = $1 AND actor_user_id = $2 ORDER BY occurred_at`,
      [action, adminId],
    );
    return r.rows as { actor_user_id: string; resource_id: string; detail: any }[];
  }

  beforeAll(async () => {
    app = await createApp();
    config = app.get<AppConfig>(APP_CONFIG);
    db = app.get(DatabaseService);
    await db.query(readFileSync(join(__dirname, '..', 'scheduling_queue.sql'), 'utf8'));
  });

  afterAll(async () => {
    await app.close();
  });

  describe('authentication and permissions', () => {
    it.each([BOOKING, QUEUE, AUDIT])('GET %s without a token returns 401 problem+json', async (path) => {
      const res = await request(app.getHttpServer()).get(path).expect(401);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
      expect(typeof res.body.traceId).toBe('string');
    });

    it('rejects a token signed with another key (401)', async () => {
      const forged = jwt.sign({ sub: adminId, permissions: ALL_PERMISSIONS }, `${signingKey(config)}-other`, {
        issuer: config.jwt.issuer,
        audience: config.jwt.audience,
      });
      const res = await request(app.getHttpServer()).get(BOOKING).set('Authorization', `Bearer ${forged}`).expect(401);
      expect(res.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');
    });

    it('rejects a token whose subject is not a UUID (401)', async () => {
      const res = await request(app.getHttpServer())
        .get(BOOKING)
        .set('Authorization', `Bearer ${token(ALL_PERMISSIONS, 'admin')}`)
        .expect(401);
      expect(res.body.code).toBe('INVALID_TOKEN_SUBJECT');
    });

    it.each([
      [BOOKING, 'booking_policy.manage'],
      [QUEUE, 'queue.policy.manage'],
      [AUDIT, 'scheduling.audit.read'],
    ])('GET %s without %s returns 403', async (path, needed) => {
      const others = ALL_PERMISSIONS.filter((p) => p !== needed);
      const res = await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token(others)}`)
        .expect(403);
      expect(res.body.code).toBe('INSUFFICIENT_PERMISSION');
    });

    it('PUT booking policy without permission returns 403 and changes nothing', async () => {
      await resetPolicies();
      await request(app.getHttpServer())
        .put(BOOKING)
        .set('Authorization', `Bearer ${token(['queue.policy.manage'])}`)
        .send({ ...BOOKING_SEED, cancellationWindowMinutes: 99 })
        .expect(403);
      const r = await db.query(`SELECT cancellation_window_minutes FROM booking_policies WHERE policy_name = 'DEFAULT'`);
      expect(r.rows[0].cancellation_window_minutes).toBe(15);
    });
  });

  describe('booking policy', () => {
    beforeEach(resetPolicies);

    it('GET returns the DEFAULT policy', async () => {
      const res = await request(app.getHttpServer()).get(BOOKING).set('Authorization', admin()).expect(200);
      expect(res.body.data).toMatchObject({ policyName: 'DEFAULT', policyType: 'BOOKING', ...BOOKING_SEED });
      expect(res.body.data.policyId).toMatch(/^[0-9a-f-]{36}$/);
      expect(typeof res.body.requestId).toBe('string');
    });

    it('PUT updates the policy and writes one audit row with before/after', async () => {
      const update = { ...BOOKING_SEED, cancellationWindowMinutes: 30, defaultSlotDurationMinutes: 20 };
      const res = await request(app.getHttpServer()).put(BOOKING).set('Authorization', admin()).send(update).expect(200);
      expect(res.body.data).toMatchObject(update);

      const get = await request(app.getHttpServer()).get(BOOKING).set('Authorization', admin()).expect(200);
      expect(get.body.data).toMatchObject(update);

      const rows = await auditRowsFor('BOOKING_POLICY_UPDATED');
      expect(rows).toHaveLength(1);
      expect(rows[0].resource_id).toBe(res.body.data.policyId);
      expect(rows[0].detail.before).toMatchObject({ cancellationWindowMinutes: 15, defaultSlotDurationMinutes: 15 });
      expect(rows[0].detail.after).toMatchObject({ cancellationWindowMinutes: 30, defaultSlotDurationMinutes: 20 });
      await db.query(`DELETE FROM scheduling_audit_logs WHERE action = 'BOOKING_POLICY_UPDATED'`);
    });

    it.each([
      ['slot duration 0', { ...BOOKING_SEED, defaultSlotDurationMinutes: 0 }, 'defaultSlotDurationMinutes'],
      ['slot capacity 0', { ...BOOKING_SEED, defaultSlotCapacity: 0 }, 'defaultSlotCapacity'],
      ['negative window', { ...BOOKING_SEED, cancellationWindowMinutes: -1 }, 'cancellationWindowMinutes'],
      ['number as string', { ...BOOKING_SEED, noShowThresholdMinutes: '15' }, 'noShowThresholdMinutes'],
      ['missing field', (({ allowOnlineReschedule, ...rest }) => rest)(BOOKING_SEED), 'allowOnlineReschedule'],
      ['unknown field', { ...BOOKING_SEED, policyName: 'HACK' }, 'policyName'],
    ])('PUT rejects %s with 422', async (_label, body, field) => {
      const res = await request(app.getHttpServer()).put(BOOKING).set('Authorization', admin()).send(body).expect(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.errors.map((e: { field: string }) => e.field)).toContain(field);
    });

    it('PUT with malformed JSON returns 400', async () => {
      const res = await request(app.getHttpServer())
        .put(BOOKING)
        .set('Authorization', admin())
        .set('Content-Type', 'application/json')
        .send('{"maxAdvanceBookingDays": ')
        .expect(400);
      expect(res.body.status).toBe(400);
    });

    it('returns 404 when no DEFAULT policy is configured', async () => {
      await db.query(`DELETE FROM booking_policies WHERE policy_name = 'DEFAULT'`);
      const get = await request(app.getHttpServer()).get(BOOKING).set('Authorization', admin()).expect(404);
      expect(get.body.code).toBe('RESOURCE_NOT_FOUND');
      await request(app.getHttpServer()).put(BOOKING).set('Authorization', admin()).send(BOOKING_SEED).expect(404);
    });
  });

  describe('queue policy', () => {
    beforeEach(resetPolicies);

    it('GET returns the DEFAULT policy (300/200/100, grace 15)', async () => {
      const res = await request(app.getHttpServer()).get(QUEUE).set('Authorization', admin()).expect(200);
      expect(res.body.data).toMatchObject(QUEUE_SEED);
      expect(Object.keys(res.body.data).sort()).toEqual(
        [...Object.keys(QUEUE_SEED), 'policyId', 'updatedAt'].sort(),
      );
    });

    it('PUT updates the policy, audits it, and does not touch existing queue tickets', async () => {
      const ticket = await db.query(
        `INSERT INTO queue_tickets (patient_id, doctor_id, branch_id, source, queue_date, ticket_number, ticket_code,
           priority_score, checked_in_at)
         VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'WALK_IN', current_date, 1, 'A001', 300, now())
         RETURNING queue_ticket_id`,
      );
      const ticketId = ticket.rows[0].queue_ticket_id as string;

      const update = { ...QUEUE_SEED, onTimePriorityScore: 500, gracePeriodMinutes: 20 };
      const res = await request(app.getHttpServer()).put(QUEUE).set('Authorization', admin()).send(update).expect(200);
      expect(res.body.data).toMatchObject(update);

      const after = await db.query(`SELECT priority_score, status FROM queue_tickets WHERE queue_ticket_id = $1`, [ticketId]);
      expect(after.rows[0]).toEqual({ priority_score: 300, status: 'WAITING' });

      const rows = await auditRowsFor('QUEUE_POLICY_UPDATED');
      expect(rows).toHaveLength(1);
      expect(rows[0].detail.before).toMatchObject({ onTimePriorityScore: 300, gracePeriodMinutes: 15 });
      expect(rows[0].detail.after).toMatchObject({ onTimePriorityScore: 500, gracePeriodMinutes: 20 });
    });

    it.each([
      ['late above on-time', { ...QUEUE_SEED, onTimePriorityScore: 200, latePriorityScore: 300 }, 'latePriorityScore'],
      ['walk-in equal to late', { ...QUEUE_SEED, walkInPriorityScore: 200 }, 'walkInPriorityScore'],
      ['score above 1000', { ...QUEUE_SEED, onTimePriorityScore: 1001 }, 'onTimePriorityScore'],
      ['negative score', { ...QUEUE_SEED, walkInPriorityScore: -1 }, 'walkInPriorityScore'],
      ['grace above 60', { ...QUEUE_SEED, gracePeriodMinutes: 61 }, 'gracePeriodMinutes'],
      ['average 0', { ...QUEUE_SEED, averageConsultationMinutes: 0 }, 'averageConsultationMinutes'],
    ])('PUT rejects %s with 422 and keeps the policy', async (_label, body, field) => {
      const res = await request(app.getHttpServer()).put(QUEUE).set('Authorization', admin()).send(body).expect(422);
      expect(res.body.errors.map((e: { field: string }) => e.field)).toContain(field);
      const get = await request(app.getHttpServer()).get(QUEUE).set('Authorization', admin()).expect(200);
      expect(get.body.data).toMatchObject(QUEUE_SEED);
    });

    it('accepts grace 0 and grace 60 (bounds)', async () => {
      for (const grace of [0, 60]) {
        await request(app.getHttpServer())
          .put(QUEUE)
          .set('Authorization', admin())
          .send({ ...QUEUE_SEED, gracePeriodMinutes: grace })
          .expect(200);
      }
    });

    it('returns 404 when no DEFAULT policy is configured', async () => {
      await db.query(`DELETE FROM queue_policies WHERE policy_name = 'DEFAULT'`);
      await request(app.getHttpServer()).get(QUEUE).set('Authorization', admin()).expect(404);
      await request(app.getHttpServer()).put(QUEUE).set('Authorization', admin()).send(QUEUE_SEED).expect(404);
    });
  });

  describe('scheduling audit logs', () => {
    const actorA = randomUUID();
    const actorB = randomUUID();
    const ticketId = randomUUID();
    const CONTRACT_FIELDS = [
      'action',
      'actorUserId',
      'auditLogId',
      'branchId',
      'detail',
      'occurredAt',
      'resourceId',
      'resourceType',
    ];
    const list = (query: Record<string, string | number>) =>
      request(app.getHttpServer()).get(AUDIT).query(query).set('Authorization', admin());

    beforeAll(async () => {
      await db.query(
        `INSERT INTO scheduling_audit_logs (actor_user_id, action, resource_type, resource_id, detail, occurred_at) VALUES
           ($1, 'QUEUE_TICKET_TRANSFERRED', 'QUEUE_TICKET', $3, '{"reasonCode":"DOCTOR_BUSY"}', '2026-01-01T08:00:00Z'),
           ($1, 'QUEUE_POLICY_UPDATED', 'QUEUE_POLICY', NULL, '{}', '2026-01-02T08:00:00Z'),
           ($2, 'QUEUE_TICKET_TRANSFERRED', 'QUEUE_TICKET', $3, '{}', '2026-01-03T08:00:00Z')`,
        [actorA, actorB, ticketId],
      );
    });

    it('filters by actor, newest first by default, with contract fields only', async () => {
      const res = await list({ actorUserId: actorA }).expect(200);
      expect(res.body.data.map((r: { action: string }) => r.action)).toEqual([
        'QUEUE_POLICY_UPDATED',
        'QUEUE_TICKET_TRANSFERRED',
      ]);
      expect(res.body.meta).toEqual({ page: 0, size: config.pagination.defaultSize, totalElements: 2, totalPages: 1 });
      for (const item of res.body.data) expect(Object.keys(item).sort()).toEqual(CONTRACT_FIELDS);
      expect(res.body.data[1]).toMatchObject({
        actorUserId: actorA,
        resourceType: 'QUEUE_TICKET',
        resourceId: ticketId,
        branchId: null,
        detail: { reasonCode: 'DOCTOR_BUSY' },
        occurredAt: '2026-01-01T08:00:00.000Z',
      });
    });

    it('filters by resource type, resource id and time range', async () => {
      const byType = await list({ actorUserId: actorA, resourceType: 'QUEUE_TICKET' }).expect(200);
      expect(byType.body.meta.totalElements).toBe(1);

      const byResource = await list({ resourceId: ticketId }).expect(200);
      expect(byResource.body.meta.totalElements).toBe(2);

      const byTime = await list({
        actorUserId: actorA,
        from: '2026-01-01T12:00:00Z',
        to: '2026-01-02T12:00:00Z',
      }).expect(200);
      expect(byTime.body.data.map((r: { action: string }) => r.action)).toEqual(['QUEUE_POLICY_UPDATED']);
    });

    it('sorts ascending and paginates', async () => {
      const asc = await list({ actorUserId: actorA, sort: 'occurredAt,asc' }).expect(200);
      expect(asc.body.data[0].action).toBe('QUEUE_TICKET_TRANSFERRED');

      const page1 = await list({ actorUserId: actorA, size: 1, page: 1 }).expect(200);
      expect(page1.body.data).toHaveLength(1);
      expect(page1.body.data[0].action).toBe('QUEUE_TICKET_TRANSFERRED');
      expect(page1.body.meta).toEqual({ page: 1, size: 1, totalElements: 2, totalPages: 2 });
    });

    it('returns an empty page when nothing matches', async () => {
      const res = await list({ actorUserId: randomUUID() }).expect(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toMatchObject({ totalElements: 0, totalPages: 0 });
    });

    it.each([
      ['size above max', () => ({ size: config.pagination.maxSize + 1 }), 'size'],
      ['size 0', () => ({ size: 0 }), 'size'],
      ['negative page', () => ({ page: -1 }), 'page'],
      ['unsupported sort', () => ({ sort: 'action,asc' }), 'sort'],
      ['actorUserId not a UUID', () => ({ actorUserId: 'abc' }), 'actorUserId'],
      ['from not ISO 8601', () => ({ from: 'yesterday' }), 'from'],
      ['from after to', () => ({ from: '2026-02-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }), 'from'],
      ['unknown parameter', () => ({ patientId: randomUUID() }), 'patientId'],
    ])('rejects %s with 422', async (_label, query, field) => {
      const res = await list(query()).expect(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.errors.map((e: { field: string }) => e.field)).toContain(field);
    });
  });
});

describe('rate limiting (#31)', () => {
  let app: INestApplication;
  let config: AppConfig;

  beforeAll(async () => {
    process.env.RATE_LIMIT_MAX = '2'; // Environment override of config.json, read when the app starts.
    app = await createApp();
    config = app.get<AppConfig>(APP_CONFIG);
  });

  afterAll(async () => {
    delete process.env.RATE_LIMIT_MAX;
    await app.close();
  });

  it('returns 429 with Retry-After and X-RateLimit-* after the limit', async () => {
    const bearer = `Bearer ${jwt.sign({ sub: randomUUID(), permissions: ['queue.policy.manage'] }, signingKey(config), {
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
    })}`;
    for (let i = 0; i < 2; i += 1) {
      await request(app.getHttpServer()).get(QUEUE).set('Authorization', bearer);
    }
    const res = await request(app.getHttpServer()).get(QUEUE).set('Authorization', bearer).expect(429);
    expect(res.body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(res.headers['x-ratelimit-limit']).toBe('2');
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    expect(Number(res.headers['x-ratelimit-reset'])).toBeGreaterThan(Date.now() / 1000 - 1);
  });
});
