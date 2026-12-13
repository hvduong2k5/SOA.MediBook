import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as http from 'http';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import {
  assertConsumerRequest,
  assertConsumerResponse,
  consumerOperation,
  consumerOperationIds,
} from './contract.assertions';
import { PiiSafeLogger } from '../src/common/pii-safe-logger';
import { ProblemDetailsFilter, ProblemException } from '../src/common/problem-details';
import { DatabaseService } from '../src/db/database.service';
import {
  ASSIGNMENT_RESOLVER,
  HttpAssignmentResolver,
} from '../src/patients/assignment.resolver';

const JWT_SECRET = process.env.JWT_SIGNING_KEY || 'change-me-in-local-only';
const JWT_ISSUER = process.env.JWT_ISSUER || 'https://identity.medibook.local';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'medibook-api';

function signJwt(payload: Record<string, unknown>): string {
  return jwt.sign(payload, JWT_SECRET, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: '15m',
  });
}

describe('Consumer Service - Registration Saga, Scope ADR & Contract (#15) E2E', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let resolver: HttpAssignmentResolver;
  let scopeServer: http.Server;
  let scopeServerPort: number;
  let scopeServerHits = 0;
  let lastScopeCorrelationId: string | undefined;
  let scopeBranchRequests: string[][] = [];
  let simulateDelayMs = 0;

  const linkedPatientId = '11111111-1111-4111-8111-111111111101';
  const linkedUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
  const walkInPatientId = '11111111-1111-4111-8111-111111111102';
  const allergyPatientId = '11111111-1111-4111-8111-111111111103';

  const doctorId = 'cccccccc-0000-4ccc-8ccc-cccccccc0001';
  const branchId = '20000000-0000-4000-8000-000000000001';
  const branchId2 = '20000000-0000-4000-8000-000000000002';
  const outsideBranchId = '20000000-0000-4000-8000-0000000000ff';
  const sagaUserId = '88888888-8888-4888-8888-888888888801';
  const createdPatientIds: string[] = [];

  beforeAll(async () => {
    process.env.OUTBOX_WORKER_ENABLED = 'false';

    // Start real local HTTP server matching Scheduling /api/v1/internal/scope/patients contract
    scopeServer = http.createServer(async (req, res) => {
      scopeServerHits += 1;
      lastScopeCorrelationId = req.headers['x-correlation-id'] as string | undefined;
      if (simulateDelayMs > 0) {
        await new Promise((r) => setTimeout(r, simulateDelayMs));
      }
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const scope = url.searchParams.get('scope');
      const reqDoctorId = url.searchParams.get('doctorId');
      const reqBranchIds = url.searchParams.getAll('branchId');

      if (scope === 'ASSIGNED' && !reqDoctorId) {
        res.writeHead(422, { 'content-type': 'application/problem+json' });
        res.end(JSON.stringify({ status: 422, code: 'VALIDATION_ERROR', errors: [{ field: 'doctorId', reason: 'doctorId is required for scope ASSIGNED' }] }));
        return;
      }
      if (scope === 'BRANCH' && reqBranchIds.length === 0) {
        res.writeHead(422, { 'content-type': 'application/problem+json' });
        res.end(JSON.stringify({ status: 422, code: 'VALIDATION_ERROR', errors: [{ field: 'branchId', reason: 'branchId is required for scope BRANCH' }] }));
        return;
      }

      let patientIds: string[] = [];
      if (scope === 'BRANCH') {
        scopeBranchRequests.push([...reqBranchIds]);
      }
      if (scope === 'BRANCH' && reqBranchIds.includes(branchId)) {
        patientIds = [linkedPatientId, walkInPatientId]; // Receptionist branch excludes allergyPatientId
      } else if (scope === 'BRANCH' && reqBranchIds.includes(branchId2)) {
        patientIds = [allergyPatientId];
      } else if (scope === 'ASSIGNED' && reqDoctorId === doctorId) {
        patientIds = [walkInPatientId];
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ patientIds }));
    });

    await new Promise<void>((resolve) => {
      scopeServer.listen(0, '127.0.0.1', () => {
        const addr = scopeServer.address() as { port: number };
        scopeServerPort = addr.port;
        resolve();
      });
    });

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
    resolver = app.get<HttpAssignmentResolver>(ASSIGNMENT_RESOLVER);
  });

  afterAll(async () => {
    delete process.env.OUTBOX_WORKER_ENABLED;
    delete process.env.SCHEDULING_SERVICE_URL;
    delete process.env.ASSIGNMENT_HTTP_TIMEOUT_MS;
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
      `DELETE FROM idempotency_records WHERE principal_key LIKE 'service:%'`,
    );
    await new Promise<void>((resolve) => scopeServer.close(() => resolve()));
    await app.close();
  });

  beforeEach(() => {
    delete process.env.SCHEDULING_SERVICE_URL;
    delete process.env.ASSIGNMENT_HTTP_TIMEOUT_MS;
    simulateDelayMs = 0;
    scopeServerHits = 0;
    lastScopeCorrelationId = undefined;
    scopeBranchRequests = [];
    resolver.clearCache();
  });

  it('Identity registration saga: 3 retries produce 1 patient + 1 outbox, diff payload -> 409, replay by userId -> same patient', async () => {
    const serviceToken = signJwt({
      sub: 'identity-service',
      tokenType: 'SERVICE',
      clientId: 'identity-service',
      permissions: ['patient.create'],
    });
    const idemKey = `saga-reg-${Date.now()}`;
    const payload = {
      userId: sagaUserId,
      firstName: 'Saga',
      lastName: 'Patient',
      gender: 'FEMALE',
    };

    const r1 = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${serviceToken}`)
      .set('Idempotency-Key', idemKey)
      .set('X-Correlation-Id', 'corr-saga-001')
      .send(payload);
    const r2 = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${serviceToken}`)
      .set('Idempotency-Key', idemKey)
      .set('X-Correlation-Id', 'corr-saga-001')
      .send(payload);
    const r3 = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${serviceToken}`)
      .set('Idempotency-Key', idemKey)
      .set('X-Correlation-Id', 'corr-saga-001')
      .send(payload);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r3.status).toBe(201);
    expect(r2.body.data.patientId).toBe(r1.body.data.patientId);
    expect(r3.body.data.patientId).toBe(r1.body.data.patientId);
    createdPatientIds.push(r1.body.data.patientId);

    const dbPatients = await db.query(
      `SELECT patient_id FROM patients WHERE user_id = $1`,
      [sagaUserId],
    );
    expect(dbPatients.rowCount).toBe(1);

    const dbOutbox = await db.query(
      `SELECT event_id FROM outbox_events WHERE aggregate_id = $1`,
      [r1.body.data.patientId],
    );
    expect(dbOutbox.rowCount).toBe(1);

    // Different payload with same Idempotency-Key -> 409
    const conflict = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${serviceToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ ...payload, firstName: 'Tampered' });
    expect(conflict.status).toBe(409);

    // Saga replay with new Idempotency-Key for same userId -> returns same patient
    const replay = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${serviceToken}`)
      .set('Idempotency-Key', `saga-replay-${Date.now()}`)
      .send(payload);
    expect(replay.status).toBe(201);
    expect(replay.body.data.patientId).toBe(r1.body.data.patientId);
  });

  it('HttpAssignmentResolver enforces Receptionist BRANCH + Doctor ASSIGNED with cache and fail-closed timeout', async () => {
    process.env.SCHEDULING_SERVICE_URL = `http://127.0.0.1:${scopeServerPort}`;
    process.env.ASSIGNMENT_HTTP_TIMEOUT_MS = '150';

    const recepToken = signJwt({
      sub: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
      roles: ['RECEPTIONIST'],
      permissions: ['patient.read.all', 'patient.update.all'],
      branchIds: [branchId],
    });

    // Receptionist BRANCH only lists branch patients (excludes BN-DEMO-0003)
    const listBranch = await request(app.getHttpServer())
      .get('/api/v1/patients?keyword=BN-DEMO')
      .set('Authorization', `Bearer ${recepToken}`);
    expect(listBranch.status).toBe(200);
    const codes = listBranch.body.data.map((p: { patientCode: string }) => p.patientCode);
    expect(codes).toContain('BN-DEMO-0001');
    expect(codes).toContain('BN-DEMO-0002');
    expect(codes).not.toContain('BN-DEMO-0003');
    expect(scopeServerHits).toBe(1);

    // Cache hit on second call -> scopeServerHits stays 1
    const getInBranch = await request(app.getHttpServer())
      .get(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(getInBranch.status).toBe(200);
    expect(scopeServerHits).toBe(1);

    // Out-of-branch patient read & update -> 403
    const getOutBranch = await request(app.getHttpServer())
      .get(`/api/v1/patients/${allergyPatientId}`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(getOutBranch.status).toBe(403);

    const patchOutBranch = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${allergyPatientId}`)
      .set('Authorization', `Bearer ${recepToken}`)
      .send({ note: 'Out-of-branch write denied' });
    expect(patchOutBranch.status).toBe(403);

    // Doctor ASSIGNED uses doctorId claim from token
    const doctorToken = signJwt({
      sub: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      roles: ['DOCTOR'],
      permissions: ['patient.read.assigned'],
      doctorId,
    });
    const doctorOk = await request(app.getHttpServer())
      .get(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(doctorOk.status).toBe(200);

    const doctorDenied = await request(app.getHttpServer())
      .get(`/api/v1/patients/${allergyPatientId}`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(doctorDenied.status).toBe(403);

    // Doctor token without doctorId claim fails closed (403) without hitting 422
    const doctorNoClaim = signJwt({
      sub: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      roles: ['DOCTOR'],
      permissions: ['patient.read.assigned'],
    });
    const doctorNoClaimRes = await request(app.getHttpServer())
      .get(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${doctorNoClaim}`);
    expect(doctorNoClaimRes.status).toBe(403);

    // Timeout -> fail-closed (returns 403 instead of leaking data)
    resolver.clearCache();
    simulateDelayMs = 400;
    const timeoutDenied = await request(app.getHttpServer())
      .get(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(timeoutDenied.status).toBe(403);
  });

  it('HttpAssignmentResolver forwards x-correlation-id and separates cache by branchIds option', async () => {
    process.env.SCHEDULING_SERVICE_URL = `http://127.0.0.1:${scopeServerPort}`;

    const doctorPrincipal = {
      userId: doctorId,
      principalKey: `user:${doctorId}`,
      isService: false,
      roles: ['DOCTOR'],
      permissions: ['patient.read.assigned'],
      doctorId,
    };
    const ids = await resolver.getScopedPatientIds(doctorPrincipal, 'ASSIGNED', {
      correlationId: 'corr-test-1',
    });
    expect(ids).toEqual([walkInPatientId]);
    expect(lastScopeCorrelationId).toBe('corr-test-1');

    // Cache key follows the effective branch set (options.branchIds ?? principal.branchIds):
    // two different branch sets must NOT share one cache entry; repeating one set hits cache.
    const recepPrincipal = {
      userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
      principalKey: 'user:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
      isService: false,
      roles: ['RECEPTIONIST'],
      permissions: ['patient.read.all'],
      branchIds: [branchId],
    };
    resolver.clearCache();
    scopeServerHits = 0;
    await resolver.getScopedPatientIds(recepPrincipal, 'BRANCH', { branchIds: ['branch-a'] });
    await resolver.getScopedPatientIds(recepPrincipal, 'BRANCH', { branchIds: ['branch-b'] });
    expect(scopeServerHits).toBe(2);
    await resolver.getScopedPatientIds(recepPrincipal, 'BRANCH', { branchIds: ['branch-a'] });
    expect(scopeServerHits).toBe(2);
  });

  it('listPatients branchId filter: per-branch upstream requests, separated cache, 403 outside granted branches', async () => {
    process.env.SCHEDULING_SERVICE_URL = `http://127.0.0.1:${scopeServerPort}`;

    const recepToken = signJwt({
      sub: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
      roles: ['RECEPTIONIST'],
      permissions: ['patient.read.all'],
      branchIds: [branchId, branchId2],
    });

    // branchId=<branch 1>: only that branch's upstream patients come back.
    const branch1Res = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${branchId}&keyword=BN-DEMO`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(branch1Res.status).toBe(200);
    const branch1Codes = branch1Res.body.data.map((p: { patientCode: string }) => p.patientCode);
    expect(branch1Codes).toContain('BN-DEMO-0001');
    expect(branch1Codes).toContain('BN-DEMO-0002');
    expect(branch1Codes).not.toContain('BN-DEMO-0003');
    expect(scopeBranchRequests).toEqual([[branchId]]);

    // branchId=<branch 2>: a second upstream request with the other branchId
    // (cache entries must be separated per effective branch set).
    const branch2Res = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${branchId2}&keyword=BN-DEMO`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(branch2Res.status).toBe(200);
    const branch2Codes = branch2Res.body.data.map((p: { patientCode: string }) => p.patientCode);
    expect(branch2Codes).toEqual(['BN-DEMO-0003']);
    expect(scopeBranchRequests).toEqual([[branchId], [branchId2]]);

    // Repeating branch 1 hits its own cache entry: no third upstream request.
    const branch1Again = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${branchId}&keyword=BN-DEMO`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(branch1Again.status).toBe(200);
    expect(scopeBranchRequests).toEqual([[branchId], [branchId2]]);

    // branchId outside the token grants -> 403 before any upstream request.
    const outsideRes = await request(app.getHttpServer())
      .get(`/api/v1/patients?branchId=${outsideBranchId}`)
      .set('Authorization', `Bearer ${recepToken}`);
    expect(outsideRes.status).toBe(403);
    expect(outsideRes.body.code).toBe('DATA_SCOPE_FORBIDDEN');
    expect(scopeBranchRequests).toEqual([[branchId], [branchId2]]);
  });

  it('SELF scope: patient A cannot read or update patient B (403)', async () => {
    const patientAToken = signJwt({
      sub: linkedUserId,
      roles: ['PATIENT'],
      permissions: ['patient.read.self', 'patient.update.self'],
    });

    const readB = await request(app.getHttpServer())
      .get(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${patientAToken}`);
    expect(readB.status).toBe(403);

    const patchB = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${walkInPatientId}`)
      .set('Authorization', `Bearer ${patientAToken}`)
      .send({ note: 'unauthorized' });
    expect(patchB.status).toBe(403);
  });

  it('Contract test: all 19 Consumer operations match OpenAPI incl. statistics op (F098)', async () => {
    const adminToken = signJwt({
      sub: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      roles: ['ADMIN'],
      permissions: [
        'patient.read.all',
        'patient.create',
        'patient.update.all',
        'patient.contact.manage.all',
        'patient.address.manage.all',
        'patient.emergency.manage.all',
        'patient.audit.read',
        'patient.statistics.read',
      ],
    });
    const selfToken = signJwt({
      sub: linkedUserId,
      roles: ['PATIENT'],
      permissions: ['patient.read.self'],
    });

    // 1. listPatients
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/patients?page=0&size=5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.data)).toBe(true);
    expect(listRes.body.meta).toMatchObject({
      page: 0,
      size: 5,
      totalElements: expect.any(Number),
      totalPages: expect.any(Number),
    });

    // 2. createPatient
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `contract-create-${Date.now()}`)
      .send(assertConsumerRequest('createPatient', {
        firstName: 'Contract',
        lastName: 'User',
        gender: 'OTHER',
        userId: null,
        middleName: null,
        dateOfBirth: null,
        note: null,
        reason: 'Contract create reason',
      }));
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.patientCode).toMatch(/^BN-/);
    expect(createRes.body.data.userId).toBeNull();
    const pid = createRes.body.data.patientId as string;
    createdPatientIds.push(pid);

    // 3. getMyPatientProfile
    const meRes = await request(app.getHttpServer())
      .get('/api/v1/patients/me')
      .set('Authorization', `Bearer ${selfToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.patientId).toBe(linkedPatientId);

    // 4. getPatient
    const getRes = await request(app.getHttpServer())
      .get(`/api/v1/patients/${pid}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.patientId).toBe(pid);

    // 5. updatePatient
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${pid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(assertConsumerRequest('updatePatient', {
        note: 'Contract verified',
        reason: 'Contract update reason',
      }));
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.note).toBe('Contract verified');

    // 6-9. Contacts CRUD (list, create, update, delete)
    const createContact = await request(app.getHttpServer())
      .post(`/api/v1/patients/${pid}/contacts`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(assertConsumerRequest('createPatientContact', {
        contactType: 'PHONE',
        contactValue: '0977000111',
        isPrimary: true,
        reason: 'Contract contact create',
      }));
    expect(createContact.status).toBe(201);
    const contactId = createContact.body.data.contactId as string;

    const listContacts = await request(app.getHttpServer())
      .get(`/api/v1/patients/${pid}/contacts?page=0&size=10`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listContacts.status).toBe(200);
    expect(listContacts.body.meta).toBeDefined();

    const updateContact = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${pid}/contacts/${contactId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(assertConsumerRequest('updatePatientContact', {
        isVerified: true,
        reason: 'Contract contact update',
      }));
    expect(updateContact.status).toBe(200);

    const deleteContact = await request(app.getHttpServer())
      .delete(`/api/v1/patients/${pid}/contacts/${contactId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteContact.status).toBe(204);

    // 10-13. Addresses CRUD (list, create, update, delete)
    const createAddress = await request(app.getHttpServer())
      .post(`/api/v1/patients/${pid}/addresses`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(assertConsumerRequest('createPatientAddress', {
        addressType: 'HOME',
        addressLine: '1 Contract Street',
        province: null,
        ward: null,
        district: null,
        isPrimary: true,
        reason: 'Contract address create',
      }));
    expect(createAddress.status).toBe(201);
    const addressId = createAddress.body.data.addressId as string;

    const listAddresses = await request(app.getHttpServer())
      .get(`/api/v1/patients/${pid}/addresses?page=0&size=10`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listAddresses.status).toBe(200);
    expect(listAddresses.body.meta).toBeDefined();

    const updateAddress = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${pid}/addresses/${addressId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(assertConsumerRequest('updatePatientAddress', {
        district: 'Quận 1',
        ward: null,
        reason: 'Contract address update',
      }));
    expect(updateAddress.status).toBe(200);

    const deleteAddress = await request(app.getHttpServer())
      .delete(`/api/v1/patients/${pid}/addresses/${addressId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteAddress.status).toBe(204);

    // 14-17. Emergency contacts CRUD (list, create, update, delete)
    const createEmergency = await request(app.getHttpServer())
      .post(`/api/v1/patients/${pid}/emergency-contacts`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(assertConsumerRequest('createEmergencyContact', {
        fullName: 'Emergency One',
        relationship: null,
        phone: '0977000222',
        note: null,
        reason: 'Contract emergency create',
      }));
    expect(createEmergency.status).toBe(201);
    const emergencyId = createEmergency.body.data.emergencyContactId as string;

    const listEmergency = await request(app.getHttpServer())
      .get(`/api/v1/patients/${pid}/emergency-contacts?page=0&size=10`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listEmergency.status).toBe(200);
    expect(listEmergency.body.meta).toBeDefined();

    const updateEmergency = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${pid}/emergency-contacts/${emergencyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(assertConsumerRequest('updateEmergencyContact', {
        relationship: 'PARENT',
        note: null,
        reason: 'Contract emergency update',
      }));
    expect(updateEmergency.status).toBe(200);

    const deleteEmergency = await request(app.getHttpServer())
      .delete(`/api/v1/patients/${pid}/emergency-contacts/${emergencyId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteEmergency.status).toBe(204);

    // 18. listPatientProfileAudit
    const listAudit = await request(app.getHttpServer())
      .get(`/api/v1/patients/${pid}/audit-logs?page=0&size=10`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listAudit.status).toBe(200);
    expect(listAudit.body.data.length).toBeGreaterThanOrEqual(1);
    expect(listAudit.body.meta).toBeDefined();

    expect(listAudit.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ actionCode: 'UPDATE', reason: 'Contract update reason' }),
      expect.objectContaining({ beforeData: null }),
      expect.objectContaining({ afterData: null }),
    ]));

    const responses = [
      ['listPatients', listRes],
      ['createPatient', createRes],
      ['getMyPatientProfile', meRes],
      ['getPatient', getRes],
      ['updatePatient', patchRes],
      ['createPatientContact', createContact],
      ['listPatientContacts', listContacts],
      ['updatePatientContact', updateContact],
      ['deletePatientContact', deleteContact],
      ['createPatientAddress', createAddress],
      ['listPatientAddresses', listAddresses],
      ['updatePatientAddress', updateAddress],
      ['deletePatientAddress', deleteAddress],
      ['createEmergencyContact', createEmergency],
      ['listEmergencyContacts', listEmergency],
      ['updateEmergencyContact', updateEmergency],
      ['deleteEmergencyContact', deleteEmergency],
      ['listPatientProfileAudit', listAudit],
    ] as const;
    expect(responses.map(([id]) => id).sort()).toEqual(
      consumerOperationIds.filter((id) => id !== 'getPatientCountStatistics').sort(),
    );
    for (const [id, response] of responses) assertConsumerResponse(id, response);

    expect(() => assertConsumerRequest('createPatientContact', {
      patientId: pid, contactType: 'PHONE', contactValue: '0977000333',
    })).toThrow(/additional properties/);
    expect(() => assertConsumerRequest('updatePatient', {
      note: 'Invalid reason', reason: 'x'.repeat(501),
    })).toThrow(/500/);
    const invalidReason = await request(app.getHttpServer())
      .patch(`/api/v1/patients/${pid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Invalid reason', reason: 'x'.repeat(501) });
    expect(invalidReason.status).toBe(422);
    assertConsumerResponse('updatePatient', invalidReason);
    expect(invalidReason.body.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'reason', message: expect.any(String), reason: expect.any(String) }),
    ]));
    expect(consumerOperation('getPatientCountStatistics').description).not.toMatch(/deferred/i);

    // 19. getPatientCountStatistics (F098): patient counts grouped by profile status
    const statsRes = await request(app.getHttpServer())
      .get('/api/v1/statistics/patients')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statsRes.status).toBe(200);
    assertConsumerResponse('getPatientCountStatistics', statsRes);
    expect(Array.isArray(statsRes.body.data)).toBe(true);
  });

  it('PiiSafeLogger never leaks patient name, phone, email, address, or token', () => {
    const captured: string[] = [];
    const logger = new PiiSafeLogger((line) => captured.push(line));

    logger.info('patient.created', {
      patientId: linkedPatientId,
      firstName: 'Nguyễn Văn An',
      phone: '0901234567',
      email: 'an.nguyen@example.com',
      addressLine: '123 Nguyễn Trãi',
      accessToken: 'secret-jwt-token',
      traceId: 'trace-123',
    });
    logger.warn('Contact 0909888777 and user@medibook.vn failed');

    const joined = captured.join('\n');
    expect(joined).not.toContain('Nguyễn Văn An');
    expect(joined).not.toContain('0901234567');
    expect(joined).not.toContain('an.nguyen@example.com');
    expect(joined).not.toContain('123 Nguyễn Trãi');
    expect(joined).not.toContain('secret-jwt-token');
    expect(joined).not.toContain('0909888777');
    expect(joined).not.toContain('user@medibook.vn');
    expect(joined).toContain('trace-123');
    expect(joined).toContain('[REDACTED]');
  });
});
