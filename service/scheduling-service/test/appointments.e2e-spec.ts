/*
 * E2E tests for issue #29: appointments (create, list, get, reschedule, cancel, history).
 * Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import {
  bearer,
  daysFromNow,
  idemKey,
  insertAppointment,
  insertSlot,
  slotCounts,
  startApp,
  TestContext,
  upsertBookingPolicy,
} from './helpers';

const HISTORY_FIELDS = ['actionCode', 'actorUserId', 'appointmentId', 'fromStatus', 'historyId', 'occurredAt', 'reason', 'toStatus'];

describe('Appointments API (#29)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const branchId = randomUUID();
  const otherBranchId = randomUUID();
  const doctorId = randomUUID();
  const otherDoctorId = randomUUID();
  const patientId = randomUUID();
  const patientUser = randomUUID();
  const receptionistUser = randomUUID();

  const SELF_PERMS = ['appointment.create.self', 'appointment.read.self', 'appointment.update.self', 'appointment.cancel.self'];
  const patient = () => bearer(ctx.config, { sub: patientUser, patientId, permissions: SELF_PERMS });
  const otherPatient = () => bearer(ctx.config, { patientId: randomUUID(), permissions: SELF_PERMS });
  const receptionist = (branches: string[] = [branchId]) =>
    bearer(ctx.config, {
      sub: receptionistUser,
      branchIds: branches,
      permissions: ['appointment.create.on_behalf', 'appointment.read.all', 'appointment.manage'],
    });
  const doctor = (id = doctorId) => bearer(ctx.config, { doctorId: id, permissions: ['appointment.read.assigned'] });
  const admin = () =>
    bearer(ctx.config, {
      roles: ['ADMIN'],
      permissions: ['appointment.read.all', 'appointment.manage', 'appointment.create.on_behalf', 'scheduling.audit.read'],
    });

  let minute = 0;
  /** A fresh OPEN slot `days` ahead (unique start time per call). */
  const newSlot = (extra: { capacity?: number; status?: 'OPEN' | 'CLOSED'; doctor?: string; branch?: string; days?: number } = {}) => {
    minute += 15;
    return insertSlot(ctx.db, {
      branchId: extra.branch ?? branchId,
      doctorId: extra.doctor ?? doctorId,
      startsAt: daysFromNow(extra.days ?? 3, minute),
      capacity: extra.capacity,
      status: extra.status,
    });
  };
  /** A slot starting `minutes` from now (inside the cancellation window when < 15). */
  const soonSlot = (minutes: number) =>
    insertSlot(ctx.db, { branchId, doctorId, startsAt: new Date(Date.now() + minutes * 60_000).toISOString() });

  const create = (body: object, auth: string, key: string = idemKey()) =>
    http().post('/api/v1/appointments').set('Authorization', auth).set('Idempotency-Key', key).send(body);
  const reschedule = (id: string, body: object, auth: string) =>
    http().post(`/api/v1/appointments/${id}/reschedule`).set('Authorization', auth).send(body);
  const cancel = (id: string, auth: string, body: object = {}) =>
    http().post(`/api/v1/appointments/${id}/cancel`).set('Authorization', auth).send(body);
  const history = (id: string, auth: string, query: object = {}) =>
    http().get(`/api/v1/appointments/${id}/history`).set('Authorization', auth).query(query);
  const historyRows = async (appointmentId: string) =>
    (
      await ctx.db.query(
        `SELECT action_code, from_status, to_status, reason FROM appointment_status_history
         WHERE appointment_id = $1 ORDER BY occurred_at, history_id`,
        [appointmentId],
      )
    ).rows;

  beforeAll(async () => {
    ctx = await startApp();
  });
  beforeEach(async () => {
    await upsertBookingPolicy(ctx.db);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('createAppointment', () => {
    it('books a slot for the patient (ONLINE) and records the note in CREATED history', async () => {
      const slotId = await newSlot();
      const res = await create({ slotId, patientId, note: 'Đau đầu kéo dài' }, patient()).expect(201);
      expect(res.body.data).toMatchObject({ slotId, patientId, doctorId, branchId, status: 'CONFIRMED', source: 'ONLINE', createdByUserId: patientUser });
      expect(res.body.data.appointmentCode).toMatch(/^APT-\d{8}-\d{6}$/);
      expect(res.body.data).not.toHaveProperty('note');
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ booked_count: 1, reserved_count: 0 });
      expect(await historyRows(res.body.data.appointmentId)).toEqual([
        { action_code: 'CREATED', from_status: null, to_status: 'CONFIRMED', reason: 'Đau đầu kéo dài' },
      ]);
    });

    it('books at the desk as RECEPTION and rejects a source that does not match the caller', async () => {
      const slotId = await newSlot({ capacity: 3 });
      const res = await create({ slotId, patientId: randomUUID() }, receptionist()).expect(201);
      expect(res.body.data).toMatchObject({ source: 'RECEPTION', createdByUserId: receptionistUser });
      const wrong = await create({ slotId, patientId, source: 'RECEPTION' }, patient()).expect(422);
      expect(wrong.body.errors.map((e: { field: string }) => e.field)).toEqual(['source']);
      expect((await slotCounts(ctx.db, slotId)).booked_count).toBe(1);
    });

    it('converts a HELD reservation given in reservationId', async () => {
      const slotId = await newSlot();
      const held = await http()
        .post('/api/v1/slot-reservations')
        .set('Authorization', patient())
        .set('Idempotency-Key', idemKey())
        .send({ slotId, patientId })
        .expect(201);
      const reservationId = held.body.data.reservationId;

      const otherSlot = await newSlot();
      const mismatch = await create({ slotId: otherSlot, patientId, reservationId }, patient()).expect(422);
      expect(mismatch.body.errors.map((e: { field: string }) => e.field)).toEqual(['reservationId']);

      const res = await create({ slotId, patientId, reservationId }, patient()).expect(201);
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ booked_count: 1, reserved_count: 0 });
      const r = await ctx.db.query(`SELECT reservation_status, appointment_id FROM reservations WHERE reservation_id = $1`, [reservationId]);
      expect(r.rows[0]).toEqual({ reservation_status: 'CONVERTED', appointment_id: res.body.data.appointmentId });
    });

    it('replays the same key and rejects the same key with another payload', async () => {
      const slotId = await newSlot({ capacity: 2 });
      const key = idemKey();
      const first = await create({ slotId, patientId }, patient(), key).expect(201);
      const again = await create({ slotId, patientId }, patient(), key).expect(201);
      expect(again.body.data.appointmentId).toBe(first.body.data.appointmentId);
      expect((await slotCounts(ctx.db, slotId)).booked_count).toBe(1);
      expect((await create({ slotId, patientId, note: 'khác' }, patient(), key).expect(409)).body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('gives the last seat to exactly one of two concurrent requests', async () => {
      const slotId = await newSlot({ capacity: 1 });
      const results = await Promise.all([
        create({ slotId, patientId: randomUUID() }, receptionist()),
        create({ slotId, patientId: randomUUID() }, receptionist()),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe('SLOT_ALREADY_BOOKED');
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ booked_count: 1, reserved_count: 0 });
    });

    it('rejects closed, far-ahead, unknown and out-of-scope bookings', async () => {
      const closed = await newSlot({ status: 'CLOSED' });
      expect((await create({ slotId: closed, patientId }, patient()).expect(409)).body.code).toBe('SLOT_NOT_AVAILABLE');
      const far = await newSlot({ days: 31 });
      expect((await create({ slotId: far, patientId }, patient()).expect(422)).body.errors[0].field).toBe('slotId');
      await create({ slotId: randomUUID(), patientId }, patient()).expect(404);
      const slotId = await newSlot();
      await create({ slotId, patientId: randomUUID() }, patient()).expect(403);
      await create({ slotId, patientId }, receptionist([otherBranchId])).expect(403);
      await http().post('/api/v1/appointments').set('Authorization', patient()).send({ slotId, patientId }).expect(400);
      await http().post('/api/v1/appointments').set('Idempotency-Key', idemKey()).send({ slotId, patientId }).expect(401);
      await create({ slotId, patientId }, doctor()).expect(403);
      await create({ slotId: 'x', patientId, note: 'n'.repeat(501) }, patient()).expect(422);
      expect((await slotCounts(ctx.db, slotId)).booked_count).toBe(0);
    });
  });

  describe('listAppointments and getAppointment', () => {
    const listBranch = randomUUID();
    const listDoctor = randomUUID();
    const listPatient = randomUUID();
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      const base = { branchId: listBranch, doctorId: listDoctor };
      ids.mineEarly = (await insertAppointment(ctx.db, { ...base, patientId: listPatient, startsAt: daysFromNow(4, 0) })).appointmentId;
      ids.mineLate = (await insertAppointment(ctx.db, { ...base, patientId: listPatient, startsAt: daysFromNow(5, 0), appointmentStatus: 'CANCELLED' }))
        .appointmentId;
      ids.otherDoctor = (
        await insertAppointment(ctx.db, { branchId: listBranch, doctorId: randomUUID(), patientId: randomUUID(), startsAt: daysFromNow(4, 30) })
      ).appointmentId;
      ids.otherBranch = (
        await insertAppointment(ctx.db, { branchId: randomUUID(), doctorId: listDoctor, patientId: randomUUID(), startsAt: daysFromNow(4, 45) })
      ).appointmentId;
    });

    const me = () => bearer(ctx.config, { patientId: listPatient, permissions: ['appointment.read.self'] });
    const list = (auth: string, query: object = {}) => http().get('/api/v1/appointments').set('Authorization', auth).query(query);
    const idsOf = (res: request.Response) => res.body.data.map((a: { appointmentId: string }) => a.appointmentId);

    it('shows a patient only their own appointments, oldest first', async () => {
      const res = await list(me()).expect(200);
      expect(idsOf(res)).toEqual([ids.mineEarly, ids.mineLate]);
      expect(res.body.meta).toEqual({ page: 0, size: ctx.config.pagination.defaultSize, totalElements: 2, totalPages: 1 });
      expect((await list(me(), { patientId: randomUUID() }).expect(403)).body.code).toBe('INSUFFICIENT_PERMISSION');
      await list(me(), { patientId: listPatient }).expect(200);
    });

    it('scopes a doctor to assigned appointments, a receptionist to branches, an admin to everything', async () => {
      expect(idsOf(await list(doctor(listDoctor)).expect(200)).sort()).toEqual([ids.mineEarly, ids.mineLate, ids.otherBranch].sort());
      const desk = bearer(ctx.config, { branchIds: [listBranch], permissions: ['appointment.read.all'] });
      expect(idsOf(await list(desk).expect(200)).sort()).toEqual([ids.mineEarly, ids.mineLate, ids.otherDoctor].sort());
      await list(desk, { branchId: randomUUID() }).expect(403);
      const all = await list(admin(), { doctorId: listDoctor }).expect(200);
      expect(all.body.meta.totalElements).toBe(3);
      await list(bearer(ctx.config, { permissions: ['appointment.read.self'] })).expect(403);
      await list(bearer(ctx.config, { permissions: ['slot.manage'] })).expect(403);
    });

    it('filters by status and time, paginates and sorts', async () => {
      expect(idsOf(await list(me(), { status: 'CANCELLED' }).expect(200))).toEqual([ids.mineLate]);
      expect(idsOf(await list(me(), { from: daysFromNow(5, 0), to: daysFromNow(6, 0) }).expect(200))).toEqual([ids.mineLate]);
      const page = await list(me(), { size: 1, page: 1 }).expect(200);
      expect(idsOf(page)).toEqual([ids.mineLate]);
      expect(page.body.meta.totalPages).toBe(2);
      expect(idsOf(await list(me(), { sort: 'scheduledAt,desc' }).expect(200))).toEqual([ids.mineLate, ids.mineEarly]);
      await list(me(), { sort: 'patientId,asc' }).expect(422);
      await list(me(), { status: 'NO_SHOW' }).expect(422);
    });

    it('gets one appointment in scope; out of scope or missing is 404', async () => {
      const res = await http().get(`/api/v1/appointments/${ids.mineEarly}`).set('Authorization', me()).expect(200);
      expect(res.body.data).toMatchObject({ appointmentId: ids.mineEarly, patientId: listPatient, branchId: listBranch });
      await http().get(`/api/v1/appointments/${ids.otherDoctor}`).set('Authorization', me()).expect(404);
      await http().get(`/api/v1/appointments/${ids.otherBranch}`).set('Authorization', doctor(listDoctor)).expect(200);
      await http().get(`/api/v1/appointments/${randomUUID()}`).set('Authorization', admin()).expect(404);
      await http().get(`/api/v1/appointments/${ids.mineEarly}`).set('Authorization', bearer(ctx.config, { permissions: ['slot.manage'] })).expect(403);
      await http().get('/api/v1/appointments/not-a-uuid').set('Authorization', admin()).expect(400);
    });
  });

  describe('rescheduleAppointment', () => {
    it('moves the appointment to a new slot and frees the old seat', async () => {
      const oldSlot = await newSlot();
      const newSlotId = await newSlot({ doctor: otherDoctorId });
      const { body } = await create({ slotId: oldSlot, patientId }, patient()).expect(201);
      const id = body.data.appointmentId;

      const res = await reschedule(id, { newSlotId, reason: 'Bận việc' }, patient()).expect(200);
      expect(res.body.data).toMatchObject({ appointmentId: id, slotId: newSlotId, doctorId: otherDoctorId, status: 'CONFIRMED' });
      expect(res.body.data.appointmentCode).toBe(body.data.appointmentCode);
      expect(res.body.data.scheduledAt).not.toBe(body.data.scheduledAt);
      expect((await slotCounts(ctx.db, oldSlot)).booked_count).toBe(0);
      expect((await slotCounts(ctx.db, newSlotId)).booked_count).toBe(1);
      expect((await historyRows(id)).map((h) => [h.action_code, h.from_status, h.to_status, h.reason])).toEqual([
        ['CREATED', null, 'CONFIRMED', null],
        ['RESCHEDULED', 'CONFIRMED', 'CONFIRMED', 'Bận việc'],
      ]);
    });

    it('keeps counters unchanged when the new slot is full, closed or the same', async () => {
      const oldSlot = await newSlot();
      const { body } = await create({ slotId: oldSlot, patientId }, patient()).expect(201);
      const id = body.data.appointmentId;
      const full = await newSlot();
      await create({ slotId: full, patientId: randomUUID() }, receptionist()).expect(201);

      expect((await reschedule(id, { newSlotId: full }, patient()).expect(409)).body.code).toBe('SLOT_ALREADY_BOOKED');
      const closed = await newSlot({ status: 'CLOSED' });
      expect((await reschedule(id, { newSlotId: closed }, patient()).expect(409)).body.code).toBe('SLOT_NOT_AVAILABLE');
      await reschedule(id, { newSlotId: oldSlot }, patient()).expect(422);
      await reschedule(id, { newSlotId: randomUUID() }, patient()).expect(404);
      await reschedule(id, { newSlotId: await newSlot({ days: 40 }) }, patient()).expect(422);
      await reschedule(id, { newSlotId: await newSlot({ branch: otherBranchId }) }, receptionist()).expect(403);
      await reschedule(id, { newSlotId: await newSlot() }, otherPatient()).expect(404);

      expect((await slotCounts(ctx.db, oldSlot)).booked_count).toBe(1);
      expect((await slotCounts(ctx.db, full)).booked_count).toBe(1);
    });

    it('applies the window and allowOnlineReschedule to patients only', async () => {
      const soon = await soonSlot(10);
      const { body } = await create({ slotId: soon, patientId }, patient()).expect(201);
      const id = body.data.appointmentId;
      await reschedule(id, { newSlotId: await newSlot() }, patient()).expect(422);
      await reschedule(id, { newSlotId: await newSlot() }, receptionist()).expect(200);

      await upsertBookingPolicy(ctx.db, { allowOnlineReschedule: false });
      const later = await newSlot();
      const second = await create({ slotId: later, patientId }, patient()).expect(201);
      await reschedule(second.body.data.appointmentId, { newSlotId: await newSlot() }, patient()).expect(422);
    });

    it('refuses to move a cancelled appointment (409)', async () => {
      const { appointmentId } = await insertAppointment(ctx.db, { branchId, doctorId, patientId, startsAt: daysFromNow(6, 5), appointmentStatus: 'CANCELLED' });
      expect((await reschedule(appointmentId, { newSlotId: await newSlot() }, patient()).expect(409)).body.code).toBe(
        'INVALID_STATE_TRANSITION',
      );
    });
  });

  describe('cancelAppointment', () => {
    it('cancels once, frees the seat and logs it', async () => {
      const slotId = await newSlot();
      const { body } = await create({ slotId, patientId }, patient()).expect(201);
      const id = body.data.appointmentId;

      const res = await cancel(id, patient(), { reason: 'Đã khỏi bệnh' }).expect(200);
      expect(res.body.data).toMatchObject({ status: 'CANCELLED', cancellationReason: 'Đã khỏi bệnh' });
      expect(res.body.data.cancelledAt).toEqual(expect.any(String));
      expect((await slotCounts(ctx.db, slotId)).booked_count).toBe(0);
      expect((await historyRows(id)).at(-1)).toEqual({
        action_code: 'CANCELLED',
        from_status: 'CONFIRMED',
        to_status: 'CANCELLED',
        reason: 'Đã khỏi bệnh',
      });
      const log = await ctx.db.query(`SELECT cancelled_by_user_id, cancellation_reason FROM appointment_cancellation_logs WHERE appointment_id = $1`, [id]);
      expect(log.rows).toEqual([{ cancelled_by_user_id: patientUser, cancellation_reason: 'Đã khỏi bệnh' }]);

      expect((await cancel(id, patient()).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      expect((await slotCounts(ctx.db, slotId)).booked_count).toBe(0);
    });

    it('refuses a completed appointment and out-of-scope callers', async () => {
      const { appointmentId } = await insertAppointment(ctx.db, { branchId, doctorId, patientId, startsAt: daysFromNow(6, 10), appointmentStatus: 'COMPLETED' });
      expect((await cancel(appointmentId, receptionist()).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      const slotId = await newSlot();
      const { body } = await create({ slotId, patientId }, patient()).expect(201);
      await cancel(body.data.appointmentId, otherPatient()).expect(404);
      await cancel(body.data.appointmentId, receptionist([otherBranchId])).expect(404);
      await cancel(body.data.appointmentId, doctor()).expect(403);
      await cancel(body.data.appointmentId, patient(), { reason: 'x'.repeat(501) }).expect(422);
    });

    it('applies the 15-minute window and allowOnlineCancellation to patients only', async () => {
      const soon = await soonSlot(10);
      const { body } = await create({ slotId: soon, patientId }, patient()).expect(201);
      await cancel(body.data.appointmentId, patient()).expect(422);
      await cancel(body.data.appointmentId, receptionist()).expect(200);
      expect((await slotCounts(ctx.db, soon)).booked_count).toBe(0);

      await upsertBookingPolicy(ctx.db, { allowOnlineCancellation: false });
      const slotId = await newSlot();
      const second = await create({ slotId, patientId }, patient()).expect(201);
      await cancel(second.body.data.appointmentId, patient()).expect(422);
      await cancel(second.body.data.appointmentId, admin()).expect(200);
    });
  });

  describe('listAppointmentHistory and the full lifecycle', () => {
    it('books, reschedules and cancels with correct counters, then lists the history', async () => {
      const first = await newSlot();
      const second = await newSlot();
      const { body } = await create({ slotId: first, patientId, note: 'Khám định kỳ' }, patient()).expect(201);
      const id = body.data.appointmentId;
      expect([(await slotCounts(ctx.db, first)).booked_count, (await slotCounts(ctx.db, second)).booked_count]).toEqual([1, 0]);
      await reschedule(id, { newSlotId: second }, patient()).expect(200);
      expect([(await slotCounts(ctx.db, first)).booked_count, (await slotCounts(ctx.db, second)).booked_count]).toEqual([0, 1]);
      await cancel(id, patient()).expect(200);
      expect([(await slotCounts(ctx.db, first)).booked_count, (await slotCounts(ctx.db, second)).booked_count]).toEqual([0, 0]);

      const res = await history(id, patient()).expect(200);
      expect(Object.keys(res.body.data[0]).sort()).toEqual(HISTORY_FIELDS);
      expect(res.body.data.map((h: { actionCode: string }) => h.actionCode)).toEqual(['CREATED', 'RESCHEDULED', 'CANCELLED']);
      expect(res.body.data[0]).toMatchObject({ appointmentId: id, reason: 'Khám định kỳ', actorUserId: patientUser, fromStatus: null });
      expect(res.body.meta.totalElements).toBe(3);

      const desc = await history(id, patient(), { sort: 'occurredAt,desc', size: 1 }).expect(200);
      expect(desc.body.data.map((h: { actionCode: string }) => h.actionCode)).toEqual(['CANCELLED']);
      await history(id, admin()).expect(200);
      await history(id, doctor()).expect(200);
      await history(id, otherPatient()).expect(404);
      await history(id, receptionist()).expect(403); // No scheduling.audit.read, read.self or read.assigned.
      await history(id, patient(), { sort: 'actionCode,asc' }).expect(422);
    });
  });

  describe('confirmAppointment (F039)', () => {
    const doctorManage = (id = doctorId) =>
      bearer(ctx.config, { doctorId: id, permissions: ['appointment.manage', 'appointment.read.assigned'] });

    const pendingAppointment = () =>
      insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId,
        startsAt: daysFromNow(4, (minute += 15)),
        appointmentStatus: 'PENDING',
      });

    it('PENDING -> CONFIRMED by the assigned doctor, with history and outbox event', async () => {
      const { appointmentId } = await pendingAppointment();
      const res = await http()
        .post(`/api/v1/appointments/${appointmentId}/confirm`)
        .set('Authorization', doctorManage())
        .expect(200);
      expect(res.body.data.status).toBe('CONFIRMED');

      const hist = await ctx.db.query(
        `SELECT action_code, from_status, to_status FROM appointment_status_history
         WHERE appointment_id = $1 ORDER BY occurred_at DESC, history_id DESC LIMIT 1`,
        [appointmentId],
      );
      expect(hist.rows[0]).toMatchObject({
        action_code: 'CONFIRMED',
        from_status: 'PENDING',
        to_status: 'CONFIRMED',
      });

      const events = await ctx.db.query(
        `SELECT routing_key, payload FROM outbox_events
         WHERE aggregate_id = $1 AND routing_key = 'scheduling.appointment.confirmed.v1'`,
        [appointmentId],
      );
      expect(events.rows).toHaveLength(1);
      expect(events.rows[0].payload.eventType).toBe('scheduling.appointment.confirmed.v1');
      expect(events.rows[0].payload.data).toMatchObject({ appointmentId, patientId, doctorId });
    });

    it('rejects confirming an already CONFIRMED appointment with 409', async () => {
      const { appointmentId } = await insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId,
        startsAt: daysFromNow(4, (minute += 15)),
      });
      const res = await http()
        .post(`/api/v1/appointments/${appointmentId}/confirm`)
        .set('Authorization', doctorManage())
        .expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('hides out-of-scope appointments from other doctors (404) and requires appointment.manage (403)', async () => {
      const { appointmentId } = await pendingAppointment();
      await http()
        .post(`/api/v1/appointments/${appointmentId}/confirm`)
        .set('Authorization', doctorManage(otherDoctorId))
        .expect(404);
      await http()
        .post(`/api/v1/appointments/${appointmentId}/confirm`)
        .set('Authorization', doctor())
        .expect(403);
      await http().post(`/api/v1/appointments/${appointmentId}/confirm`).expect(401);
    });
  });
});
