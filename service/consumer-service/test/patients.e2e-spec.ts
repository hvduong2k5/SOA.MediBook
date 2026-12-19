import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter, ProblemException } from '../src/common/problem-details';
import { RateLimitGuard } from '../src/common/rate-limit.guard';
import { DatabaseService } from '../src/db/database.service';

const JWT_SECRET = process.env.JWT_SIGNING_KEY || 'change-me-in-local-only';
const JWT_ISSUER = process.env.JWT_ISSUER || 'https://identity.medibook.local';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'medibook-api';

function signToken(payload: {
  sub: string;
  roles?: string[];
  permissions: string[];
  doctorId?: string;
  branchIds?: string[];
  assignedPatientIds?: string[];
  branchPatientIds?: string[];
}): string {
  return jwt.sign(payload, JWT_SECRET, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: '15m',
  });
}

describe('Consumer Service - Patients Profile API (#12) E2E', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let rateLimitGuard: RateLimitGuard;

  const linkedPatientId = '11111111-1111-4111-8111-111111111101';
  const linkedUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
  const walkInPatientId = '11111111-1111-4111-8111-111111111102';
  const unlinkedUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99';
  const receptionistUserId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
  const doctorUserId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  const createdPatientIds: string[] = [];

  beforeAll(async () => {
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
    rateLimitGuard = app.get(RateLimitGuard);
  });

  afterAll(async () => {
    if (createdPatientIds.length > 0) {
      await db.query(`DELETE FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])`, [
        createdPatientIds,
      ]);
      await db.query(`DELETE FROM patient_profile_audit WHERE patient_id = ANY($1::uuid[])`, [
        createdPatientIds,
      ]);
      await db.query(`DELETE FROM patients WHERE patient_id = ANY($1::uuid[])`, [
        createdPatientIds,
      ]);
    }
    await db.query(
      `DELETE FROM idempotency_records WHERE principal_key LIKE 'user:%' AND operation_scope = 'createPatient'`,
    );
    await app.close();
  });

  beforeEach(() => {
    delete process.env.RATE_LIMIT_MAX;
    rateLimitGuard.reset();
  });

  it('returns 401 RFC 9457 ErrorEnvelope with application/problem+json when missing token', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/patients/me');
    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      traceId: expect.any(String),
    });
  });

  it('GET /api/v1/patients/me returns linked patient profile and 404 when unlinked', async () => {
    const patientToken = signToken({
      sub: linkedUserId,
      roles: ['PATIENT'],
      permissions: ['patient.read.self'],
    });
    const okRes = await request(app.getHttpServer())
      .get('/api/v1/patients/me')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.patientId).toBe(linkedPatientId);

    const unlinkedToken = signToken({
      sub: unlinkedUserId,
      roles: ['PATIENT'],
      permissions: ['patient.read.self'],
    });
    const notFoundRes = await request(app.getHttpServer())
      .get('/api/v1/patients/me')
      .set('Authorization', `Bearer ${unlinkedToken}`);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.code).toBe('PATIENT_PROFILE_NOT_FOUND');
    expect(notFoundRes.body.traceId).toBeTruthy();
  });

  it('POST /api/v1/patients enforces Idempotency-Key (400 missing, 201 create, retry same patient, 409 conflict, 422 invalid DOB)', async () => {
    const recepToken = signToken({
      sub: receptionistUserId,
      roles: ['RECEPTIONIST'],
      permissions: ['patient.create', 'patient.read.all', 'patient.contact.manage.all', 'patient.address.manage.all'],
    });

    // 400 missing Idempotency-Key
    const missingKeyRes = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${recepToken}`)
      .send({ firstName: 'Walk', lastName: 'In' });
    expect(missingKeyRes.status).toBe(400);
    expect(missingKeyRes.body.code).toBe('MISSING_IDEMPOTENCY_KEY');

    // 422 future dateOfBirth
    const futureDobRes = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${recepToken}`)
      .set('Idempotency-Key', 'idem-future-dob-001')
      .send({ firstName: 'Future', lastName: 'Dob', dateOfBirth: '2099-01-01' });
    expect(futureDobRes.status).toBe(422);
    expect(futureDobRes.body.code).toBe('INVALID_DATE_OF_BIRTH');

    // 201 create walk-in patient
    const payload = {
      firstName: 'Hùng',
      lastName: 'Phạm',
      gender: 'MALE',
      note: 'Walk-in E2E test',
      phone: '0900000189',
      address: '12 Đường Kiểm Thử',
      dateOfBirth: '1996-08-12',
    };
    const idemKey = `idem-create-${Date.now()}`;
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${recepToken}`)
      .set('Idempotency-Key', idemKey)
      .send(payload);
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.userId).toBeNull();
    expect(createRes.body.data.patientCode).toMatch(/^BN-/);
    createdPatientIds.push(createRes.body.data.patientId);

    // Retry with same key + same payload -> returns same patient
    const retryRes = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${recepToken}`)
      .set('Idempotency-Key', idemKey)
      .send(payload);
    expect(retryRes.status).toBe(201);
    expect(retryRes.body.data.patientId).toBe(createRes.body.data.patientId);

    expect(retryRes.body.data.dateOfBirth).toBe('1996-08-12');
    const contacts = await db.query(
      'SELECT contact_value FROM patient_contacts WHERE patient_id = $1 AND is_primary',
      [createRes.body.data.patientId],
    );
    const addresses = await db.query(
      'SELECT address_line FROM patient_addresses WHERE patient_id = $1 AND is_primary',
      [createRes.body.data.patientId],
    );
    expect(contacts.rows).toEqual([{ contact_value: payload.phone }]);
    expect(addresses.rows).toEqual([{ address_line: payload.address }]);

    // Reuse same key with different payload -> 409
    const conflictRes = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${recepToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ ...payload, firstName: 'Khác' });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(conflictRes.body.code).toBe('IDEMPOTENCY_KEY_REUSED');

    // Verify stored replay payload is encrypted (not plaintext JSON) and key version is recorded
    const idemRow = await db.query<{
      response_body_encrypted: Buffer;
      response_key_version: string | null;
    }>(
      `SELECT response_body_encrypted, response_key_version
       FROM idempotency_records
       WHERE idempotency_key = $1`,
      [idemKey],
    );
    expect(idemRow.rowCount).toBe(1);
    expect(idemRow.rows[0].response_key_version).toBe('v1');
    expect(() => JSON.parse(idemRow.rows[0].response_body_encrypted.toString('utf8'))).toThrow();

    // Expire the idempotency record (>48h TTL) -> reusing key must NOT replay expired record
    await db.query(
      `UPDATE idempotency_records
       SET created_at = now() - INTERVAL '49 hours',
           expires_at = now() - INTERVAL '1 hour'
       WHERE idempotency_key = $1`,
      [idemKey],
    );
    const afterExpiryRes = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${recepToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ ...payload, firstName: 'SauHếtHạn' });
    expect(afterExpiryRes.status).toBe(201);
    expect(afterExpiryRes.body.data.patientId).not.toBe(createRes.body.data.patientId);
    createdPatientIds.push(afterExpiryRes.body.data.patientId);
  });

  it('GET /api/v1/patients/{patientId} returns 400 invalid UUID, 404 missing, 403 out-of-scope (not 404)', async () => {
    const patientToken = signToken({
      sub: linkedUserId,
      roles: ['PATIENT'],
      permissions: ['patient.read.self'],
    });

    const badUuid = await request(app.getHttpServer())
      .get('/api/v1/patients/not-a-uuid')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(badUuid.status).toBe(400);

    const notFound = await request(app.getHttpServer())
      .get('/api/v1/patients/99999999-9999-4999-8999-999999999999')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(notFound.status).toBe(404);

    // Walk-in patient exists, but patientToken only has SELF -> MUST be 403
    const forbidden = await request(app.getHttpServer())
      .get(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('DATA_SCOPE_FORBIDDEN');

    // Doctor with ASSIGNED scope
    const doctorToken = signToken({
      sub: doctorUserId,
      roles: ['DOCTOR'],
      permissions: ['patient.read.assigned'],
      assignedPatientIds: [walkInPatientId],
    });
    const assignedOk = await request(app.getHttpServer())
      .get(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(assignedOk.status).toBe(200);
  });

  it('GET /api/v1/patients filters, paginates, enforces ASSIGNED, and returns empty meta', async () => {
    const recepToken = signToken({
      sub: receptionistUserId,
      roles: ['RECEPTIONIST'],
      permissions: ['patient.read.all'],
    });
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/patients?keyword=BN-DEMO-0001&page=0&pageSize=10')
      .set('Authorization', `Bearer ${recepToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBe(1);
    expect(listRes.body.meta.totalElements).toBe(1);

    // Keyword search by phone contact
    const byPhoneRes = await request(app.getHttpServer())
      .get('/api/v1/patients?keyword=0901000001')
      .set('Authorization', `Bearer ${recepToken}`);
    expect(byPhoneRes.status).toBe(200);
    expect(byPhoneRes.body.data.some((p: { patientCode: string }) => p.patientCode === 'BN-DEMO-0001')).toBe(true);

    const emptyRes = await request(app.getHttpServer())
      .get('/api/v1/patients?keyword=NO_MATCH_XYZ_999')
      .set('Authorization', `Bearer ${recepToken}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.data).toEqual([]);
    expect(emptyRes.body.meta.totalElements).toBe(0);
  });

  it('GET /api/v1/patients rejects keyword longer than 100 chars (DTO validation)', async () => {
    const recepToken = signToken({
      sub: receptionistUserId,
      roles: ['RECEPTIONIST'],
      permissions: ['patient.read.all'],
    });
    const res = await request(app.getHttpServer())
      .get(`/api/v1/patients?keyword=${'a'.repeat(101)}`)
      .set('Authorization', `Bearer ${recepToken}`);
    // Service ValidationPipe maps DTO validation failures to 422 VALIDATION_ERROR.
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('GET /api/v1/patients?branchId enforces BRANCH scope for receptionist (403 outside, 200 inside, 200 empty)', async () => {
    const branchA = '20000000-0000-4000-8000-0000000000a1';
    const branchB = '20000000-0000-4000-8000-0000000000b2';
    const outsideBranch = '20000000-0000-4000-8000-0000000000ff';
    // Standalone harness (no SCHEDULING_SERVICE_URL): branchPatientIds claim is the
    // BRANCH scoped-id set, branchIds claim is the granted branch list.
    const recepToken = signToken({
      sub: receptionistUserId,
      roles: ['RECEPTIONIST'],
      permissions: ['patient.read.all'],
      branchIds: [branchA, branchB],
      branchPatientIds: [linkedPatientId],
    });

    // branchId outside the granted branches -> 403 DATA_SCOPE_FORBIDDEN (never widen scope)
    const forbidden = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${outsideBranch}`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('DATA_SCOPE_FORBIDDEN');

    // branchId inside the granted branches -> only the branch-scoped patient is returned
    const inScope = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${branchA}`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(inScope.status).toBe(200);
    expect(inScope.body.data.map((p: { patientId: string }) => p.patientId)).toEqual([
      linkedPatientId,
    ]);
    expect(inScope.body.meta.totalElements).toBe(1);

    // In-scope branch + keyword with no match -> 200 empty, not an error
    const empty = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${branchA}&keyword=NO_MATCH_XYZ_999`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(empty.status).toBe(200);
    expect(empty.body.data).toEqual([]);
    expect(empty.body.meta.totalElements).toBe(0);
  });

  it('GET /api/v1/patients?branchId narrows ASSIGNED (doctor) and patient.read.all scopes', async () => {
    const branchA = '20000000-0000-4000-8000-0000000000a1';

    // ASSIGNED doctor: result is ASSIGNED ids intersected with the branch's patients.
    const doctorBranchToken = signToken({
      sub: doctorUserId,
      roles: ['DOCTOR'],
      permissions: ['patient.read.assigned'],
      assignedPatientIds: [linkedPatientId, walkInPatientId],
      branchPatientIds: [linkedPatientId],
    });
    const doctorRes = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${branchA}`)
      .set('Authorization', `Bearer ${doctorBranchToken}`);
    expect(doctorRes.status).toBe(200);
    expect(doctorRes.body.data.map((p: { patientId: string }) => p.patientId)).toEqual([
      linkedPatientId,
    ]);

    // patient.read.all (non-receptionist): branchId filters via the BRANCH scoped set.
    const adminBranchToken = signToken({
      sub: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      roles: ['ADMIN'],
      permissions: ['patient.read.all'],
      branchPatientIds: [linkedPatientId],
    });
    const adminRes = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${branchA}`)
      .set('Authorization', `Bearer ${adminBranchToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.map((p: { patientId: string }) => p.patientId)).toEqual([
      linkedPatientId,
    ]);
  });

  it('PATCH /api/v1/patients/{patientId} enforces scope, forbids changing patientCode, and writes audit JSONB', async () => {
    const patientToken = signToken({
      sub: linkedUserId,
      roles: ['PATIENT'],
      permissions: ['patient.update.self'],
    });

    // Cannot update another patient
    const forbiddenOther = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ note: 'hack' });
    expect(forbiddenOther.status).toBe(403);

    // Cannot change patientCode
    const immutableCode = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${linkedPatientId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ patientCode: 'BN-NEW-CODE' });
    expect(immutableCode.status).toBe(409);
    expect(immutableCode.body.code).toBe('PATIENT_CODE_IMMUTABLE');

    // Valid self update + audit check
    const newNote = `Cập nhật E2E ${Date.now()}`;
    const updateOk = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${linkedPatientId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ note: newNote, reason: 'Bệnh nhân tự cập nhật ghi chú' });
    expect(updateOk.status).toBe(200);
    expect(updateOk.body.data.note).toBe(newNote);

    const auditRes = await db.query(
      `SELECT actor_user_id, action_code, before_data, after_data, reason
       FROM patient_profile_audit
       WHERE patient_id = $1 AND action_code = 'UPDATE'
       ORDER BY audit_id DESC LIMIT 1`,
      [linkedPatientId],
    );
    expect(auditRes.rowCount).toBe(1);
    expect(auditRes.rows[0].actor_user_id).toBe(linkedUserId);
    expect(auditRes.rows[0].after_data.note).toBe(newNote);
    expect(auditRes.rows[0].reason).toBe('Bệnh nhân tự cập nhật ghi chú');

    // Receptionist BRANCH scope on PATCH: in-branch allowed, out-of-branch forbidden (403)
    const recepBranchToken = signToken({
      sub: receptionistUserId,
      roles: ['RECEPTIONIST'],
      permissions: ['patient.update.all'],
      branchPatientIds: [linkedPatientId],
    });
    const recepOutBranch = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${recepBranchToken}`)
      .send({ note: 'Outside branch attempt' });
    expect(recepOutBranch.status).toBe(403);
    expect(recepOutBranch.body.code).toBe('DATA_SCOPE_FORBIDDEN');

    const recepInBranch = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${linkedPatientId}`)
      .set('Authorization', `Bearer ${recepBranchToken}`)
      .send({ note: newNote, reason: 'In-branch update' });
    expect(recepInBranch.status).toBe(200);
  });

  it('returns 429 with Retry-After, X-RateLimit-* and application/problem+json when rate limit exceeded', async () => {
    process.env.RATE_LIMIT_MAX = '2';
    const token = signToken({
      sub: linkedUserId,
      roles: ['PATIENT'],
      permissions: ['patient.read.self'],
    });
    await request(app.getHttpServer()).get('/api/v1/patients/me').set('Authorization', `Bearer ${token}`);
    await request(app.getHttpServer()).get('/api/v1/patients/me').set('Authorization', `Bearer ${token}`);
    const third = await request(app.getHttpServer())
      .get('/api/v1/patients/me')
      .set('Authorization', `Bearer ${token}`);
    expect(third.status).toBe(429);
    expect(third.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(third.headers['retry-after']).toBeDefined();
    expect(third.headers['x-ratelimit-limit']).toBe('2');
    expect(third.headers['x-ratelimit-remaining']).toBe('0');
    expect(third.headers['x-ratelimit-reset']).toBeDefined();
    expect(third.body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(third.body.traceId).toBeTruthy();
  });

  describe('patient count statistics (F098)', () => {
    const adminStatsToken = () =>
      signToken({
        sub: 'dddddddd-dddd-4ddd-8ddd-dddddddddd01',
        roles: ['ADMIN'],
        permissions: ['patient.statistics.read'],
      });
    const receptionistStatsToken = () =>
      signToken({
        sub: receptionistUserId,
        roles: ['RECEPTIONIST'],
        permissions: ['patient.statistics.read'],
        branchIds: ['20000000-0000-4000-8000-000000000001'],
      });

    async function insertPatientAt(status: string, createdAt: string): Promise<string> {
      const id = `99999999-9999-4999-8999-${String(createdPatientIds.length + 1).padStart(12, '0')}`;
      const code = `BN-STAT-${createdPatientIds.length + 1}`;
      await db.query(
        `INSERT INTO patients (patient_id, patient_code, first_name, last_name, profile_status, created_at)
         VALUES ($1, $2, 'Stat', 'Test', $3, $4)`,
        [id, code, status, createdAt],
      );
      createdPatientIds.push(id);
      return id;
    }

    it('counts patients grouped by profile status within the created_at range', async () => {
      await insertPatientAt('ACTIVE', '2030-01-05T02:00:00.000Z');
      await insertPatientAt('ACTIVE', '2030-01-05T03:00:00.000Z');
      await insertPatientAt('INACTIVE', '2030-01-06T02:00:00.000Z');

      const day1 = await request(app.getHttpServer())
        .get('/api/v1/statistics/patients?from=2030-01-05&to=2030-01-05')
        .set('Authorization', `Bearer ${adminStatsToken()}`);
      expect(day1.status).toBe(200);
      expect(day1.body.data).toEqual([{ profileStatus: 'ACTIVE', patientCount: 2 }]);

      const all = await request(app.getHttpServer())
        .get('/api/v1/statistics/patients?from=2030-01-01&to=2030-01-31')
        .set('Authorization', `Bearer ${adminStatsToken()}`);
      expect(all.status).toBe(200);
      expect(all.body.data).toEqual(
        expect.arrayContaining([
          { profileStatus: 'ACTIVE', patientCount: 2 },
          { profileStatus: 'INACTIVE', patientCount: 1 },
        ]),
      );
    });

    it('returns an empty list for a range without patients', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/statistics/patients?from=2031-01-01&to=2031-01-31')
        .set('Authorization', `Bearer ${adminStatsToken()}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });

    it('rejects non-GLOBAL principals and inverted ranges', async () => {
      const recep = await request(app.getHttpServer())
        .get('/api/v1/statistics/patients')
        .set('Authorization', `Bearer ${receptionistStatsToken()}`);
      expect(recep.status).toBe(403);
      expect(recep.body.code).toBe('DATA_SCOPE_FORBIDDEN');

      const inverted = await request(app.getHttpServer())
        .get('/api/v1/statistics/patients?from=2030-02-01&to=2030-01-01')
        .set('Authorization', `Bearer ${adminStatsToken()}`);
      expect(inverted.status).toBe(422);
    });
  });
});
