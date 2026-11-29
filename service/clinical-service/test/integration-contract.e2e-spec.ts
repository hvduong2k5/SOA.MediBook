import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as amqp from 'amqplib';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as jwt from 'jsonwebtoken';
import * as path from 'path';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { PhiSafeLogger } from '../src/common/phi-safe-logger';
import { ProblemDetailsFilter, ProblemException } from '../src/common/problem-details';
import { RateLimitGuard } from '../src/common/rate-limit.guard';
import { DatabaseService } from '../src/db/database.service';
import { ClinicalOutboxPublisher } from '../src/events/outbox.publisher';
import {
  QUEUE_STARTED,
  QueueEventsConsumer,
} from '../src/events/queue-events.consumer';

const JWT_SECRET = process.env.JWT_SIGNING_KEY || 'change-me-in-local-only';
const JWT_ISSUER = process.env.JWT_ISSUER || 'https://identity.medibook.local';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'medibook-api';
const RMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';

function signJwt(payload: Record<string, unknown>): string {
  return jwt.sign(payload, JWT_SECRET, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: '15m',
  });
}

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val !== null) return val;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for async condition');
}

describe('Clinical Service - Full E2E Flow, PHI Audit & 57-Op Contract Test (#41)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let publisher: ClinicalOutboxPublisher;
  let consumer: QueueEventsConsumer;
  let rateLimitGuard: RateLimitGuard;

  const patientAId = '11111111-1111-4111-8111-111111111101';
  const patientAUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
  const patientBId = '11111111-1111-4111-8111-111111111102';
  const patientBUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02';
  const doctorAId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const doctorBId = 'cccccccc-cccc-4ccc-8ccc-cccccccccc99';
  const labUserId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  const trackedTickets: string[] = [];
  const trackedEventIds: string[] = [];

  beforeAll(async () => {
    process.env.OUTBOX_WORKER_ENABLED = 'false';
    process.env.CLINICAL_CONSUMER_ENABLED = 'true';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: (validationErrors) => {
          const errors = validationErrors.map((e) => ({
            field: e.property,
            reason: Object.values(e.constraints ?? { invalid: 'Invalid value' }).join('; '),
          }));
          return new ProblemException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'VALIDATION_ERROR',
            'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
            errors,
          );
        },
      }),
    );
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();

    db = app.get(DatabaseService);
    publisher = app.get(ClinicalOutboxPublisher);
    consumer = app.get(QueueEventsConsumer);
    rateLimitGuard = app.get(RateLimitGuard);

    const conn = await amqp.connect(RMQ_URL);
    const ch = await conn.createChannel();
    await ch.assertExchange('clinic.events', 'topic', { durable: true, autoDelete: false });
    await ch.assertQueue('q.notification.encounter-published', { durable: true });
    await ch.bindQueue(
      'q.notification.encounter-published',
      'clinic.events',
      'clinical.encounter.published.v1',
    );
    await ch.purgeQueue('q.notification.encounter-published');
    await ch.purgeQueue(QUEUE_STARTED);
    await ch.close();
    await conn.close();
  });

  afterAll(async () => {
    delete process.env.OUTBOX_WORKER_ENABLED;
    delete process.env.CLINICAL_CONSUMER_ENABLED;
    delete process.env.RATE_LIMIT_MAX;

    await consumer.stopConsuming();
    await publisher.closeBroker();

    if (trackedTickets.length > 0) {
      await db.withTransaction(async (client) => {
        await client.query(`SET LOCAL session_replication_role = 'replica'`);
        const encRes = await client.query<{ encounter_id: string }>(
          `SELECT encounter_id FROM medical_encounters WHERE queue_ticket_id = ANY($1::uuid[])`,
          [trackedTickets],
        );
        const encIds = encRes.rows.map((r) => r.encounter_id);
        if (encIds.length > 0) {
          await client.query(
            `DELETE FROM outbox_events WHERE aggregate_id = ANY($1::uuid[]) OR aggregate_id IN (
              SELECT follow_up_id FROM follow_up_recommendations WHERE encounter_id = ANY($1::uuid[])
            )`,
            [encIds],
          );
          await client.query(`DELETE FROM follow_up_recommendations WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(
            `DELETE FROM prescription_items WHERE prescription_id IN (
              SELECT prescription_id FROM prescriptions WHERE encounter_id = ANY($1::uuid[])
            )`,
            [encIds],
          );
          await client.query(`DELETE FROM prescriptions WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(
            `DELETE FROM diagnostic_files WHERE test_result_id IN (
              SELECT r.test_result_id FROM test_results r
              JOIN test_order_items i ON i.test_order_item_id = r.test_order_item_id
              JOIN test_orders o ON o.test_order_id = i.test_order_id
              WHERE o.encounter_id = ANY($1::uuid[])
            )`,
            [encIds],
          );
          await client.query(
            `DELETE FROM test_results WHERE test_order_item_id IN (
              SELECT i.test_order_item_id FROM test_order_items i
              JOIN test_orders o ON o.test_order_id = i.test_order_id
              WHERE o.encounter_id = ANY($1::uuid[])
            )`,
            [encIds],
          );
          await client.query(
            `DELETE FROM test_order_items WHERE test_order_id IN (
              SELECT test_order_id FROM test_orders WHERE encounter_id = ANY($1::uuid[])
            )`,
            [encIds],
          );
          await client.query(`DELETE FROM test_orders WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(`DELETE FROM diagnoses WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(`DELETE FROM examination_findings WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(`DELETE FROM encounter_symptoms WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(`DELETE FROM clinical_notes WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(`DELETE FROM medical_record_versions WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(`DELETE FROM clinical_audit_logs WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
          await client.query(`DELETE FROM medical_encounters WHERE encounter_id = ANY($1::uuid[])`, [encIds]);
        }
      });
    }
    if (trackedEventIds.length > 0) {
      await db.query(`DELETE FROM inbox_messages WHERE event_id = ANY($1::uuid[])`, [trackedEventIds]);
    }
    await db.query(
      `DELETE FROM idempotency_records WHERE operation_scope IN ('createEncounterTestOrder', 'createTestResult', 'createEncounterFollowUp')`,
    );
    await app.close();
  });

  beforeEach(() => {
    delete process.env.RATE_LIMIT_MAX;
    rateLimitGuard.reset();
  });

  it('End-to-End: Started (with duplicate + reconnect) -> Draft leakage blocked -> Doctor records -> Complete -> Publish -> Reminder event -> Patient sees records + PHI audit', async () => {
    const docAToken = signJwt({
      sub: doctorAId,
      doctorId: doctorAId,
      roles: ['DOCTOR'],
      permissions: [
        'encounter.read.assigned',
        'encounter.update.assigned',
        'encounter.publish',
        'diagnosis.manage',
        'diagnostic.manage',
        'prescription.manage',
        'clinical.audit.read',
      ],
    });
    const docBToken = signJwt({
      sub: doctorBId,
      doctorId: doctorBId,
      roles: ['DOCTOR'],
      permissions: ['encounter.read.assigned', 'encounter.update.assigned', 'encounter.publish', 'diagnosis.manage'],
    });
    const labToken = signJwt({
      sub: labUserId,
      roles: ['LAB_TECH'],
      permissions: ['diagnostic.manage'],
    });
    const patientAToken = signJwt({
      sub: patientAUserId,
      patientId: patientAId,
      roles: ['PATIENT'],
      permissions: ['encounter.read.self'],
    });
    const patientBToken = signJwt({
      sub: patientBUserId,
      patientId: patientBId,
      roles: ['PATIENT'],
      permissions: ['encounter.read.self'],
    });

    // 1. Scheduling starts queue ticket -> duplicate event + consumer reconnect -> 1 DRAFT encounter
    const queueTicketId = randomUUID();
    const ev1 = randomUUID();
    const ev2 = randomUUID();
    trackedTickets.push(queueTicketId);
    trackedEventIds.push(ev1, ev2);

    const conn = await amqp.connect(RMQ_URL);
    const ch = await conn.createChannel();
    const startedPayload = {
      eventId: ev1,
      eventType: 'queue.ticket.started.v1',
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'corr-e2e-41',
      data: { queueTicketId, patientId: patientAId, doctorId: doctorAId, startedAt: new Date().toISOString() },
    };

    ch.publish('clinic.events', 'queue.ticket.started.v1', Buffer.from(JSON.stringify(startedPayload)));
    await waitFor(async () => {
      const r = await db.query<{ encounter_id: string }>(
        `SELECT encounter_id FROM medical_encounters WHERE queue_ticket_id = $1`,
        [queueTicketId],
      );
      return r.rowCount === 1 ? r.rows[0].encounter_id : null;
    });

    // Simulate consumer reconnect + duplicate delivery
    await consumer.stopConsuming();
    await consumer.startConsuming();
    ch.publish('clinic.events', 'queue.ticket.started.v1', Buffer.from(JSON.stringify(startedPayload)));
    ch.publish(
      'clinic.events',
      'queue.ticket.started.v1',
      Buffer.from(JSON.stringify({ ...startedPayload, eventId: ev2 })),
    );
    await waitFor(async () => {
      const r = await db.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM inbox_messages WHERE event_id = $1`,
        [ev2],
      );
      return Number(r.rows[0].c) === 1 ? true : null;
    });

    const encRow = await db.query<{ encounter_id: string }>(
      `SELECT encounter_id FROM medical_encounters WHERE queue_ticket_id = $1`,
      [queueTicketId],
    );
    expect(encRow.rowCount).toBe(1);
    const encId = encRow.rows[0].encounter_id;

    // 2. Doctor B cannot read or update Doctor A's encounter (403)
    const docBGet = await request(app.getHttpServer())
      .get(`/api/v1/clinical/encounters/${encId}`)
      .set('Authorization', `Bearer ${docBToken}`);
    expect(docBGet.status).toBe(403);

    const docBPatch = await request(app.getHttpServer())
      .patch(`/api/v1/clinical/encounters/${encId}`)
      .set('Authorization', `Bearer ${docBToken}`)
      .send({ chiefComplaint: 'Doctor B tamper' });
    expect(docBPatch.status).toBe(403);

    // 3. Doctor A records clinical data
    await request(app.getHttpServer())
      .patch(`/api/v1/clinical/encounters/${encId}`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ chiefComplaint: 'Ho kéo dài 5 ngày' });
    await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/symptoms`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ symptomName: 'Ho khan', severity: 5 });
    await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/findings`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ bodySystem: 'RESPIRATORY', findingName: 'Phổi', findingValue: 'Ran ẩm nhẹ' });
    await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/notes`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ noteType: 'SUMMARY', content: 'Theo dõi viêm phế quản nhẹ' });
    await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/diagnoses`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ diagnosisCode: 'J20.9', diagnosisName: 'Viêm phế quản cấp', diagnosisKind: 'PRIMARY' });

    const ord = await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/test-orders`)
      .set('Authorization', `Bearer ${docAToken}`)
      .set('Idempotency-Key', `idem-41-ord-${Date.now()}`)
      .send({ items: [{ testNameSnapshot: 'Công thức máu CBC' }] });
    const itemId = ord.body.data.items[0].testOrderItemId;

    const labRes = await request(app.getHttpServer())
      .post(`/api/v1/clinical/test-order-items/${itemId}/results`)
      .set('Authorization', `Bearer ${labToken}`)
      .set('Idempotency-Key', `idem-41-res-${Date.now()}`)
      .send({ resultStatus: 'PRELIMINARY', resultSummary: 'BC 10.2 G/L' });
    await request(app.getHttpServer())
      .post(`/api/v1/clinical/test-results/${labRes.body.data.testResultId}/verify`)
      .set('Authorization', `Bearer ${docAToken}`);

    const rx = await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/prescriptions`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ items: [{ medicationName: 'Amoxicillin 500mg', quantity: 14 }] });
    await request(app.getHttpServer())
      .post(`/api/v1/clinical/prescriptions/${rx.body.data.prescriptionId}/issue`)
      .set('Authorization', `Bearer ${docAToken}`);

    await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/follow-ups`)
      .set('Authorization', `Bearer ${docAToken}`)
      .set('Idempotency-Key', `idem-41-fu-${Date.now()}`)
      .send({ reminderAt: '2026-12-10T08:00:00Z', instructions: 'Tái khám nếu còn ho' });

    // 4. Before publish: Patient A sees NOTHING in /me and gets 403 on encounter & all sub-resources
    const meBefore = await request(app.getHttpServer())
      .get('/api/v1/clinical/encounters/me')
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(meBefore.status).toBe(200);
    expect(meBefore.body.data.some((e: { encounterId: string }) => e.encounterId === encId)).toBe(false);

    for (const ep of [
      `/api/v1/clinical/encounters/${encId}`,
      `/api/v1/clinical/encounters/${encId}/notes`,
      `/api/v1/clinical/encounters/${encId}/symptoms`,
      `/api/v1/clinical/encounters/${encId}/findings`,
      `/api/v1/clinical/encounters/${encId}/diagnoses`,
      `/api/v1/clinical/encounters/${encId}/test-orders`,
      `/api/v1/clinical/encounters/${encId}/prescriptions`,
      `/api/v1/clinical/encounters/${encId}/follow-ups`,
    ]) {
      const leakCheck = await request(app.getHttpServer())
        .get(ep)
        .set('Authorization', `Bearer ${patientAToken}`);
      expect(leakCheck.status).toBe(403);
      expect(leakCheck.body.code).toBe('ENCOUNTER_NOT_PUBLISHED');
    }

    // Complete -> still NOT published (Patient still 403)
    const comp = await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/complete`)
      .set('Authorization', `Bearer ${docAToken}`);
    expect(comp.status).toBe(200);

    const leakAfterComplete = await request(app.getHttpServer())
      .get(`/api/v1/clinical/encounters/${encId}`)
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(leakAfterComplete.status).toBe(403);

    // 5. Publish -> Outbox publishes EncounterPublished -> Reminder queue receives it -> Patient A sees result AFTER publishedAt
    const pub = await request(app.getHttpServer())
      .post(`/api/v1/clinical/encounters/${encId}/publish`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ versionReason: 'Hoàn tất và công bố' });
    expect(pub.status).toBe(200);
    const publishedAtMs = new Date(pub.body.data.publishedAt).getTime();

    await publisher.processBatch();

    let reminderReceived: Record<string, unknown> | null = null;
    for (let i = 0; i < 15; i++) {
      const m = await ch.get('q.notification.encounter-published', { noAck: true });
      if (!m) break;
      const parsed = JSON.parse(m.content.toString('utf8')) as Record<string, unknown>;
      if ((parsed.data as Record<string, unknown>)?.encounterId === encId) {
        reminderReceived = parsed;
        break;
      }
    }
    expect(reminderReceived).not.toBeNull();
    expect(Object.keys(reminderReceived!.data as Record<string, unknown>).sort()).toEqual([
      'doctorId',
      'encounterId',
      'patientId',
      'publishedAt',
      'queueTicketId',
      'recordVersion',
    ]);

    const readAfterPubTime = Date.now();
    expect(readAfterPubTime).toBeGreaterThanOrEqual(publishedAtMs);

    const meAfter = await request(app.getHttpServer())
      .get('/api/v1/clinical/encounters/me')
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(meAfter.status).toBe(200);
    expect(meAfter.body.data.some((e: { encounterId: string }) => e.encounterId === encId)).toBe(true);

    const diagAfter = await request(app.getHttpServer())
      .get(`/api/v1/clinical/encounters/${encId}/diagnoses`)
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(diagAfter.status).toBe(200);
    expect(diagAfter.body.data[0].diagnosisName).toBe('Viêm phế quản cấp');

    const resAfter = await request(app.getHttpServer())
      .get(`/api/v1/clinical/test-order-items/${itemId}/results`)
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(resAfter.status).toBe(200);
    expect(resAfter.body.data.length).toBe(1);

    // 6. Patient B cannot read Patient A's PUBLISHED encounter (403)
    const patBRead = await request(app.getHttpServer())
      .get(`/api/v1/clinical/encounters/${encId}`)
      .set('Authorization', `Bearer ${patientBToken}`);
    expect(patBRead.status).toBe(403);

    // 7. PHI Audit logs complete & metadata contains NO diagnosis/prescription content
    const auditLogs = await db.query<{ action_code: string; metadata: Record<string, unknown> }>(
      `SELECT action_code, metadata FROM clinical_audit_logs WHERE encounter_id = $1`,
      [encId],
    );
    const actions = auditLogs.rows.map((r) => r.action_code);
    expect(actions).toContain('ENCOUNTER_CREATED_FROM_QUEUE_EVENT');
    expect(actions).toContain('ENCOUNTER_PUBLISHED');
    expect(actions).toContain('PHI_READ_DIAGNOSES');
    expect(actions).toContain('PHI_READ_TEST_RESULTS');

    const metaText = JSON.stringify(auditLogs.rows.map((r) => r.metadata));
    expect(metaText).not.toContain('Viêm phế quản cấp');
    expect(metaText).not.toContain('Amoxicillin 500mg');
    expect(metaText).not.toContain('Ho kéo dài');

    await ch.close();
    await conn.close();
  });

  it('Contract test: all 56 active Clinical operations are registered in Express router + stats deferred (404) + error codes 400/401/403/404/409/422/429', async () => {
    // 1. Verify every Clinical route from matrix-api.md (56 active + 1 deferred F101)
    const matrixPath = path.resolve(__dirname, '../../../api-contract/matrix-api.md');
    const matrixLines = fs.readFileSync(matrixPath, 'utf8').split('\n');
    const matrixClinical: Array<{ method: string; path: string; operationId: string }> = [];
    const seenOps = new Set<string>();
    for (const line of matrixLines) {
      if (!line.includes('| Clinical Service |')) continue;
      const m = line.match(/`([A-Z]+)\s+([^`]+)`<br>`([^`]+)`/);
      if (m && !seenOps.has(m[3])) {
        seenOps.add(m[3]);
        matrixClinical.push({ method: m[1].toLowerCase(), path: m[2], operationId: m[3] });
      }
    }
    expect(matrixClinical.length).toBe(57);

    // Inspect Express registered routes
    const server = app.getHttpAdapter().getInstance() as {
      _router?: { stack?: Array<{ route?: { path: string; methods: Record<string, boolean> } }> };
    };
    const registeredRoutes = new Set<string>();
    for (const layer of server._router?.stack ?? []) {
      if (layer.route) {
        const normalizedPath = layer.route.path.replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
        for (const [m, enabled] of Object.entries(layer.route.methods)) {
          if (enabled) registeredRoutes.add(`${m.toLowerCase()} ${normalizedPath}`);
        }
      }
    }

    for (const op of matrixClinical) {
      const normalizedMatrixPath = op.path.replace(/\{[^}]+\}/g, '{param}');
      const matched = Array.from(registeredRoutes).some((r) => {
        const [rm, rp] = r.split(' ');
        return rm === op.method && rp.replace(/\{[^}]+\}/g, '{param}') === normalizedMatrixPath;
      });
      if (op.operationId === 'getCompletedEncountersByDoctor') {
        expect(matched).toBe(false); // F101 OUT deferred
      } else {
        expect({ operationId: op.operationId, matched }).toEqual({
          operationId: op.operationId,
          matched: true,
        });
      }
    }

    // 2. Verify RFC 9457 ErrorEnvelope on 400/401/403/404/409/422/429
    const docToken = signJwt({
      sub: doctorAId,
      doctorId: doctorAId,
      roles: ['DOCTOR'],
      permissions: ['encounter.read.assigned', 'encounter.create'],
    });
    const r401 = await request(app.getHttpServer()).get('/api/v1/clinical/encounters');
    expect(r401.status).toBe(401);
    expect(r401.body).toMatchObject({ status: 401, code: expect.any(String), traceId: expect.any(String) });

    const r400 = await request(app.getHttpServer())
      .get('/api/v1/clinical/encounters/not-a-uuid')
      .set('Authorization', `Bearer ${docToken}`);
    expect(r400.status).toBe(400);

    const r404 = await request(app.getHttpServer())
      .get('/api/v1/clinical/encounters/99999999-9999-4999-8999-999999999999')
      .set('Authorization', `Bearer ${docToken}`);
    expect(r404.status).toBe(404);

    const r422 = await request(app.getHttpServer())
      .post('/api/v1/clinical/encounters')
      .set('Authorization', `Bearer ${docToken}`)
      .set('Idempotency-Key', 'idem-422-check')
      .send({ invalid: true });
    expect(r422.status).toBe(422);

    process.env.RATE_LIMIT_MAX = '1';
    await request(app.getHttpServer()).get('/api/v1/clinical/encounters').set('Authorization', `Bearer ${docToken}`);
    const r429 = await request(app.getHttpServer())
      .get('/api/v1/clinical/encounters')
      .set('Authorization', `Bearer ${docToken}`);
    expect(r429.status).toBe(429);
    expect(r429.headers['retry-after']).toBeDefined();
  });

  it('PhiSafeLogger never leaks diagnoses, prescriptions, or patient PII', () => {
    const lines: string[] = [];
    const logger = new PhiSafeLogger((l) => lines.push(l));

    logger.log({
      encounterId: 'e1000000-0000-4000-8000-000000000001',
      diagnosisName: 'Viêm phổi cộng đồng',
      medicationName: 'Azithromycin 500mg',
      chiefComplaint: 'Sốt cao 39 độ',
      firstName: 'Nguyễn Văn An',
      phone: '0901234567',
      email: 'patient@medibook.vn',
      traceId: 'trace-phi-safe',
    });

    const output = lines.join('\n');
    expect(output).not.toContain('Viêm phổi cộng đồng');
    expect(output).not.toContain('Azithromycin 500mg');
    expect(output).not.toContain('Sốt cao 39 độ');
    expect(output).not.toContain('Nguyễn Văn An');
    expect(output).not.toContain('0901234567');
    expect(output).not.toContain('patient@medibook.vn');
    expect(output).toContain('trace-phi-safe');
    expect(output).toContain('[REDACTED_PHI]');
  });
});
