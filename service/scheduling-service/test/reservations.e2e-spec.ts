/*
 * E2E tests for issue #28: slot reservations (hold, read, release, convert) and the expiry job.
 * Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { ReservationExpiryJob } from '../src/reservations/reservation-expiry.job';
import {
  bearer,
  daysFromNow,
  idemKey,
  insertSlot,
  slotCounts,
  startApp,
  TestContext,
  upsertBookingPolicy,
} from './helpers';

const RESERVATION_FIELDS = [
  'appointmentId',
  'cancellationReason',
  'cancelledAt',
  'convertedAt',
  'createdAt',
  'expiresAt',
  'patientId',
  'reservationId',
  'reservedAt',
  'slotId',
  'status',
  'updatedAt',
];
const APPOINTMENT_FIELDS = [
  'appointmentCode',
  'appointmentId',
  'branchId',
  'cancellationReason',
  'cancelledAt',
  'completedAt',
  'createdAt',
  'createdByUserId',
  'doctorId',
  'patientId',
  'queueTicketId',
  'roomId',
  'scheduledAt',
  'slotId',
  'source',
  'specialtyId',
  'startedAt',
  'status',
  'updatedAt',
];

describe('Slot reservations API (#28)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const branchId = randomUUID();
  const otherBranchId = randomUUID();
  const patientUser = randomUUID();
  const patientId = randomUUID();
  const receptionistUser = randomUUID();

  const patient = () =>
    bearer(ctx.config, {
      sub: patientUser,
      patientId,
      permissions: ['appointment.create.self', 'appointment.read.self', 'appointment.update.self'],
    });
  const otherPatient = () =>
    bearer(ctx.config, {
      patientId: randomUUID(),
      permissions: ['appointment.create.self', 'appointment.read.self', 'appointment.update.self'],
    });
  const receptionist = (branches: string[] = [branchId]) =>
    bearer(ctx.config, {
      sub: receptionistUser,
      branchIds: branches,
      permissions: ['appointment.create.on_behalf', 'appointment.read.all', 'appointment.manage'],
    });

  const doctorId = randomUUID();
  let startMinute = 0;
  /** A fresh slot two days ahead in `branchId` (unique start time per call). */
  const newSlot = (extra: { capacity?: number; status?: 'OPEN' | 'CLOSED' } = {}) => {
    startMinute += 15;
    return insertSlot(ctx.db, { branchId, doctorId, startsAt: daysFromNow(2, startMinute), ...extra });
  };

  const hold = (body: object, auth: string, key: string = idemKey()) =>
    http().post('/api/v1/slot-reservations').set('Authorization', auth).set('Idempotency-Key', key).send(body);
  const convert = (reservationId: string, auth: string, key: string = idemKey()) =>
    http()
      .post(`/api/v1/slot-reservations/${reservationId}/convert`)
      .set('Authorization', auth)
      .set('Idempotency-Key', key);
  const release = (reservationId: string, auth: string, body: object = {}) =>
    http().post(`/api/v1/slot-reservations/${reservationId}/release`).set('Authorization', auth).send(body);

  beforeAll(async () => {
    ctx = await startApp();
    await upsertBookingPolicy(ctx.db);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('createSlotReservation', () => {
    it('holds a seat for the patient (201) with a TTL from config', async () => {
      const slotId = await newSlot();
      const res = await hold({ slotId, patientId }, patient()).expect(201);
      expect(Object.keys(res.body.data).sort()).toEqual(RESERVATION_FIELDS);
      expect(res.body.data).toMatchObject({ slotId, patientId, status: 'HELD', appointmentId: null });
      const ttlMs = Date.parse(res.body.data.expiresAt) - Date.parse(res.body.data.reservedAt);
      expect(ttlMs).toBe(ctx.config.reservation.holdTtlSeconds * 1000);
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ reserved_count: 1, booked_count: 0 });
    });

    it('enforces authentication and data scope', async () => {
      const slotId = await newSlot({ capacity: 5 });
      await http().post('/api/v1/slot-reservations').set('Idempotency-Key', idemKey()).send({ slotId, patientId }).expect(401);
      // Patient booking for someone else, patient token without patientId claim, receptionist of another branch.
      await hold({ slotId, patientId: randomUUID() }, patient()).expect(403);
      await hold({ slotId, patientId }, bearer(ctx.config, { permissions: ['appointment.create.self'] })).expect(403);
      await hold({ slotId, patientId }, receptionist([otherBranchId])).expect(403);
      await hold({ slotId, patientId }, bearer(ctx.config, { permissions: ['appointment.read.self'] })).expect(403);
      expect((await slotCounts(ctx.db, slotId)).reserved_count).toBe(0);
      await hold({ slotId, patientId: randomUUID() }, receptionist()).expect(201);
    });

    it('requires a valid Idempotency-Key header (400)', async () => {
      const slotId = await newSlot();
      const missing = await http()
        .post('/api/v1/slot-reservations')
        .set('Authorization', patient())
        .send({ slotId, patientId })
        .expect(400);
      expect(missing.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      await hold({ slotId, patientId }, patient(), 'short').expect(400);
      await hold({ slotId, patientId }, patient(), 'k'.repeat(129)).expect(400);
    });

    it('replays the same key + payload and rejects the same key with another payload', async () => {
      const slotId = await newSlot({ capacity: 3 });
      const key = idemKey();
      const first = await hold({ slotId, patientId }, patient(), key).expect(201);
      const replay = await hold({ slotId, patientId }, patient(), key).expect(201);
      expect(replay.body.data).toEqual(first.body.data);
      expect((await slotCounts(ctx.db, slotId)).reserved_count).toBe(1);

      const otherSlot = await newSlot();
      const reused = await hold({ slotId: otherSlot, patientId }, patient(), key).expect(409);
      expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect((await slotCounts(ctx.db, otherSlot)).reserved_count).toBe(0);
    });

    it('gives the last seat to exactly one of two concurrent requests', async () => {
      const slotId = await newSlot({ capacity: 1 });
      const results = await Promise.all([
        hold({ slotId, patientId: randomUUID() }, receptionist()),
        hold({ slotId, patientId: randomUUID() }, receptionist()),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe('SLOT_ALREADY_BOOKED');
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ reserved_count: 1, booked_count: 0 });
    });

    it('rejects a closed slot, a past slot and an unknown slot', async () => {
      const closed = await newSlot({ status: 'CLOSED' });
      expect((await hold({ slotId: closed, patientId }, patient()).expect(409)).body.code).toBe('SLOT_NOT_AVAILABLE');
      const past = await insertSlot(ctx.db, { branchId, startsAt: '2026-01-05T02:00:00Z' });
      expect((await hold({ slotId: past, patientId }, patient()).expect(409)).body.code).toBe('SLOT_NOT_AVAILABLE');
      await hold({ slotId: randomUUID(), patientId }, patient()).expect(404);
    });

    it('rejects a slot beyond maxAdvanceBookingDays (422)', async () => {
      const far = await insertSlot(ctx.db, { branchId, startsAt: daysFromNow(31) });
      const res = await hold({ slotId: far, patientId }, patient()).expect(422);
      expect(res.body.errors.map((e: { field: string }) => e.field)).toEqual(['slotId']);
      expect((await slotCounts(ctx.db, far)).reserved_count).toBe(0);
    });

    it('validates the body (422)', async () => {
      const res = await hold({ slotId: 'nope' }, patient()).expect(422);
      expect(res.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['patientId', 'slotId']);
    });
  });

  describe('getSlotReservation and releaseSlotReservation', () => {
    it('reads within scope only (404 otherwise)', async () => {
      const slotId = await newSlot();
      const { body } = await hold({ slotId, patientId }, patient()).expect(201);
      const id = body.data.reservationId;
      await http().get(`/api/v1/slot-reservations/${id}`).set('Authorization', patient()).expect(200);
      await http().get(`/api/v1/slot-reservations/${id}`).set('Authorization', receptionist()).expect(200);
      await http().get(`/api/v1/slot-reservations/${id}`).set('Authorization', otherPatient()).expect(404);
      await http().get(`/api/v1/slot-reservations/${id}`).set('Authorization', receptionist([otherBranchId])).expect(404);
      await http().get(`/api/v1/slot-reservations/${randomUUID()}`).set('Authorization', patient()).expect(404);
      await http().get(`/api/v1/slot-reservations/${id}`).expect(401);
    });

    it('lets the slot doctor (ASSIGNED) and an admin (GLOBAL) read it', async () => {
      const slotId = await newSlot();
      const { body } = await hold({ slotId, patientId }, patient()).expect(201);
      const url = `/api/v1/slot-reservations/${body.data.reservationId}`;
      const doctor = (id: string) => bearer(ctx.config, { doctorId: id, permissions: ['appointment.read.assigned'] });
      await http().get(url).set('Authorization', doctor(doctorId)).expect(200);
      await http().get(url).set('Authorization', doctor(randomUUID())).expect(404);
      const admin = bearer(ctx.config, { roles: ['ADMIN'], permissions: ['appointment.read.all'] });
      await http().get(url).set('Authorization', admin).expect(200);
    });

    it('releases a HELD reservation once and is idempotent afterwards', async () => {
      const slotId = await newSlot();
      const { body } = await hold({ slotId, patientId }, patient()).expect(201);
      const id = body.data.reservationId;
      await release(id, otherPatient()).expect(404);

      const res = await release(id, patient(), { reason: 'Đổi ý' }).expect(200);
      expect(res.body.data).toMatchObject({ status: 'RELEASED', cancellationReason: 'Đổi ý' });
      expect(res.body.data.cancelledAt).toEqual(expect.any(String));
      expect((await slotCounts(ctx.db, slotId)).reserved_count).toBe(0);

      const again = await release(id, patient()).expect(200);
      expect(again.body.data.status).toBe('RELEASED');
      expect((await slotCounts(ctx.db, slotId)).reserved_count).toBe(0);
    });
  });

  describe('convertSlotReservation', () => {
    it('turns a HELD reservation into a CONFIRMED appointment in one transaction', async () => {
      const slotId = await newSlot();
      const { body } = await hold({ slotId, patientId }, patient()).expect(201);
      const id = body.data.reservationId;
      const key = idemKey();

      const res = await convert(id, patient(), key).expect(201);
      const appt = res.body.data;
      expect(Object.keys(appt).sort()).toEqual(APPOINTMENT_FIELDS);
      expect(appt).toMatchObject({
        slotId,
        patientId,
        branchId,
        status: 'CONFIRMED',
        source: 'ONLINE',
        queueTicketId: null,
        createdByUserId: patientUser,
      });
      expect(appt.appointmentCode).toMatch(/^APT-\d{8}-\d{6}$/);
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ booked_count: 1, reserved_count: 0 });

      const reservation = await http().get(`/api/v1/slot-reservations/${id}`).set('Authorization', patient()).expect(200);
      expect(reservation.body.data).toMatchObject({ status: 'CONVERTED', appointmentId: appt.appointmentId });
      const history = await ctx.db.query(
        `SELECT action_code, to_status, actor_user_id FROM appointment_status_history WHERE appointment_id = $1`,
        [appt.appointmentId],
      );
      expect(history.rows).toEqual([{ action_code: 'CREATED', to_status: 'CONFIRMED', actor_user_id: patientUser }]);

      // Retry with the same key returns the same appointment; a new key on a converted reservation is a 409.
      const replay = await convert(id, patient(), key).expect(201);
      expect(replay.body.data.appointmentId).toBe(appt.appointmentId);
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ booked_count: 1, reserved_count: 0 });
      expect((await convert(id, patient()).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      expect((await release(id, patient()).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('marks appointments booked at the desk as RECEPTION', async () => {
      const slotId = await newSlot();
      const walkPatient = randomUUID();
      const { body } = await hold({ slotId, patientId: walkPatient }, receptionist()).expect(201);
      const res = await convert(body.data.reservationId, receptionist()).expect(201);
      expect(res.body.data).toMatchObject({ source: 'RECEPTION', patientId: walkPatient, createdByUserId: receptionistUser });
    });

    it('rejects a slot that was closed while held, a missing key and an out-of-scope caller', async () => {
      const slotId = await newSlot({ capacity: 2 });
      const { body } = await hold({ slotId, patientId }, patient()).expect(201);
      const id = body.data.reservationId;
      await http().post(`/api/v1/slot-reservations/${id}/convert`).set('Authorization', patient()).expect(400);
      await convert(id, otherPatient()).expect(404);
      await ctx.db.query(`UPDATE slots SET slot_status = 'CLOSED' WHERE slot_id = $1`, [slotId]);
      expect((await convert(id, patient()).expect(409)).body.code).toBe('SLOT_NOT_AVAILABLE');
    });
  });

  describe('reservation expiry', () => {
    it('rejects converting an expired hold and the job releases its seat', async () => {
      const slotId = await newSlot();
      const { body } = await hold({ slotId, patientId }, patient()).expect(201);
      const id = body.data.reservationId;
      await ctx.db.query(
        `UPDATE reservations SET reserved_at = now() - interval '10 minutes', expires_at = now() - interval '1 second'
         WHERE reservation_id = $1`,
        [id],
      );

      // Not swept yet: still HELD in the table, but convert must refuse it.
      expect((await convert(id, patient()).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');

      const expired = await ctx.app.get(ReservationExpiryJob).expireDue();
      expect(expired).toBeGreaterThanOrEqual(1);
      const after = await http().get(`/api/v1/slot-reservations/${id}`).set('Authorization', patient()).expect(200);
      expect(after.body.data.status).toBe('EXPIRED');
      expect((await slotCounts(ctx.db, slotId)).reserved_count).toBe(0);
      expect((await release(id, patient()).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
    });
  });
});
