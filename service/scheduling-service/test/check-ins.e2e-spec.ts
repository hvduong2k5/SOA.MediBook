/*
 * E2E tests for issue #30: check-in (priority, grace period, duplicates, ticket numbers) and walk-in.
 * Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import {
  bearer,
  idemKey,
  insertAppointment,
  insertSlot,
  minutesFromNow,
  noonTimezone,
  startApp,
  TestContext,
  upsertBookingPolicy,
  upsertQueuePolicy,
} from './helpers';

const CHECK_IN_FIELDS = [
  'appointmentId',
  'arrivalType',
  'checkInId',
  'checkInMethod',
  'checkedInAt',
  'createdAt',
  'patientId',
  'queueTicket',
];
const TICKET_FIELDS = [
  'appointmentId',
  'branchId',
  'calledAt',
  'cancellationReason',
  'cancelledAt',
  'checkedInAt',
  'completedAt',
  'createdAt',
  'doctorId',
  'estimatedWaitMinutes',
  'patientId',
  'position',
  'priorityScore',
  'queueTicketId',
  'roomId',
  'source',
  'startedAt',
  'status',
  'ticketCode',
  'ticketNumber',
  'updatedAt',
];

describe('Check-in and walk-in API (#30)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const desk = (branches: string[]) =>
    bearer(ctx.config, {
      branchIds: branches,
      permissions: ['queue.checkin', 'queue.walkin.create', 'queue.read.all'],
    });
  const checkIn = (body: object, auth: string, key: string = idemKey()) =>
    http().post('/api/v1/check-ins').set('Authorization', auth).set('Idempotency-Key', key).send(body);
  const walkIn = (body: object, auth: string, key: string = idemKey()) =>
    http().post('/api/v1/walk-ins').set('Authorization', auth).set('Idempotency-Key', key).send(body);
  const appointmentAt = (branchId: string, doctorId: string, minutes: number, patientId = randomUUID()) =>
    insertAppointment(ctx.db, {
      branchId,
      doctorId,
      patientId,
      startsAt: minutesFromNow(minutes),
    });
  const ticketsOf = async (appointmentId: string) =>
    (await ctx.db.query(`SELECT source FROM queue_tickets WHERE appointment_id = $1`, [appointmentId])).rows;

  beforeAll(async () => {
    process.env.TIMEZONE = noonTimezone();
    ctx = await startApp();
    await upsertBookingPolicy(ctx.db);
    await upsertQueuePolicy(ctx.db);
  });
  afterAll(async () => {
    delete process.env.TIMEZONE;
    await ctx.app.close();
  });

  describe('checkInPatient', () => {
    it('gives an on-time patient priority 300 and the head of the doctor queue', async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      const patientId = randomUUID();
      const { appointmentId } = await appointmentAt(branchId, doctorId, 30, patientId);

      const res = await checkIn({ appointmentId }, desk([branchId])).expect(201);
      expect(Object.keys(res.body.data).sort()).toEqual(CHECK_IN_FIELDS);
      expect(Object.keys(res.body.data.queueTicket).sort()).toEqual(TICKET_FIELDS);
      expect(res.body.data).toMatchObject({
        appointmentId,
        patientId,
        checkInMethod: 'RECEPTION',
        arrivalType: 'ON_TIME',
      });
      expect(res.body.data.queueTicket).toMatchObject({
        appointmentId,
        patientId,
        doctorId,
        branchId,
        source: 'APPOINTMENT',
        status: 'WAITING',
        priorityScore: 300,
        ticketNumber: 1,
        ticketCode: 'A001',
        position: 1,
        estimatedWaitMinutes: 0,
      });
      const a = await ctx.db.query(`SELECT queue_ticket_id, status FROM appointments WHERE appointment_id = $1`, [appointmentId]);
      expect(a.rows[0]).toEqual({
        queue_ticket_id: res.body.data.queueTicket.queueTicketId,
        status: 'CONFIRMED',
      });
      const h = await ctx.db.query(`SELECT action_code FROM appointment_status_history WHERE appointment_id = $1`, [
        appointmentId,
      ]);
      expect(h.rows.map((r) => r.action_code)).toEqual(['CHECKED_IN']);
    });

    it('gives a patient 5 minutes late priority 200 (LATE_WITHIN_GRACE)', async () => {
      const branchId = randomUUID();
      const { appointmentId } = await appointmentAt(branchId, randomUUID(), -5);
      const res = await checkIn({ appointmentId, checkInMethod: 'SELF_SERVICE' }, desk([branchId])).expect(201);
      expect(res.body.data).toMatchObject({
        arrivalType: 'LATE_WITHIN_GRACE',
        checkInMethod: 'SELF_SERVICE',
      });
      expect(res.body.data.queueTicket.priorityScore).toBe(200);
    });

    it('past the grace period: 422, appointment EXPIRED + NO_SHOW history, and a walk-in still works', async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      const patientId = randomUUID();
      const { appointmentId } = await appointmentAt(branchId, doctorId, -20, patientId);

      const res = await checkIn({ appointmentId }, desk([branchId])).expect(422);
      expect(res.body.code).toBe('GRACE_PERIOD_EXCEEDED');
      const a = await ctx.db.query(`SELECT status, queue_ticket_id FROM appointments WHERE appointment_id = $1`, [appointmentId]);
      expect(a.rows[0]).toEqual({ status: 'EXPIRED', queue_ticket_id: null });
      const h = await ctx.db.query(
        `SELECT action_code, from_status, to_status FROM appointment_status_history WHERE appointment_id = $1`,
        [appointmentId],
      );
      expect(h.rows).toEqual([
        {
          action_code: 'NO_SHOW',
          from_status: 'CONFIRMED',
          to_status: 'EXPIRED',
        },
      ]);
      expect(await ticketsOf(appointmentId)).toEqual([]);

      // A second attempt does not create an APPOINTMENT ticket either.
      expect((await checkIn({ appointmentId }, desk([branchId])).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');

      const w = await walkIn({ patientId, branchId, requestedDoctorId: doctorId, reason: 'Đến trễ' }, desk([branchId])).expect(
        201,
      );
      expect(w.body.data.queueTicket).toMatchObject({
        source: 'WALK_IN',
        appointmentId: null,
        priorityScore: 100,
        doctorId,
      });
      expect(w.body.data.queueTicket.ticketCode).toMatch(/^W\d{3}$/);
      expect(await ticketsOf(appointmentId)).toEqual([]);
    });

    it('creates one ticket for repeated or concurrent check-ins', async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      const { appointmentId } = await appointmentAt(branchId, doctorId, 30);
      const key = idemKey();
      const auth = desk([branchId]); // Idempotency keys are scoped to the principal (token sub).
      const first = await checkIn({ appointmentId }, auth, key).expect(201);
      const replay = await checkIn({ appointmentId }, auth, key).expect(201);
      expect(replay.body.data.checkInId).toBe(first.body.data.checkInId);
      expect((await checkIn({ appointmentId }, desk([branchId])).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');

      const other = await appointmentAt(branchId, doctorId, 45);
      const results = await Promise.all([
        checkIn({ appointmentId: other.appointmentId }, desk([branchId])),
        checkIn({ appointmentId: other.appointmentId }, desk([branchId])),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await ticketsOf(other.appointmentId)).toEqual([{ source: 'APPOINTMENT' }]);
    });

    it('numbers tickets 1..n per branch and day without duplicates under concurrency', async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      const appts = await Promise.all([30, 40, 50].map((m) => appointmentAt(branchId, doctorId, m)));
      const results = await Promise.all([
        ...appts.map((a) => checkIn({ appointmentId: a.appointmentId }, desk([branchId]))),
        walkIn({ patientId: randomUUID(), branchId, requestedDoctorId: doctorId }, desk([branchId])),
        walkIn({ patientId: randomUUID(), branchId, requestedDoctorId: doctorId }, desk([branchId])),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
      const numbers = results.map((r) => r.body.data.queueTicket.ticketNumber).sort((x: number, y: number) => x - y);
      expect(numbers).toEqual([1, 2, 3, 4, 5]);
      // Another branch starts again at 1.
      const elsewhere = randomUUID();
      const e = await appointmentAt(elsewhere, randomUUID(), 30);
      expect(
        (await checkIn({ appointmentId: e.appointmentId }, desk([elsewhere])).expect(201)).body.data.queueTicket.ticketNumber,
      ).toBe(1);
    });

    it('rejects another day, a cancelled appointment, other branches and bad requests', async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      const tomorrow = await appointmentAt(branchId, doctorId, 24 * 60);
      await checkIn({ appointmentId: tomorrow.appointmentId }, desk([branchId])).expect(422);

      const cancelled = await insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId: randomUUID(),
        startsAt: minutesFromNow(60),
        appointmentStatus: 'CANCELLED',
      });
      expect((await checkIn({ appointmentId: cancelled.appointmentId }, desk([branchId])).expect(409)).body.code).toBe(
        'INVALID_STATE_TRANSITION',
      );

      const { appointmentId } = await appointmentAt(branchId, doctorId, 30);
      await checkIn({ appointmentId }, desk([randomUUID()])).expect(404);
      await checkIn({ appointmentId: randomUUID() }, desk([branchId])).expect(404);
      await http()
        .post('/api/v1/check-ins')
        .set('Authorization', desk([branchId]))
        .send({ appointmentId })
        .expect(400);
      await http().post('/api/v1/check-ins').set('Idempotency-Key', idemKey()).send({ appointmentId }).expect(401);
      await checkIn(
        { appointmentId },
        bearer(ctx.config, {
          branchIds: [branchId],
          permissions: ['queue.read.all'],
        }),
      ).expect(403);
      await checkIn({ appointmentId: 'x', checkInMethod: 'FAX' }, desk([branchId])).expect(422);
      expect(await ticketsOf(appointmentId)).toEqual([]);
    });
  });

  describe('createWalkInTicket', () => {
    const branchId = randomUUID();
    const busyDoctor = randomUUID();
    const freeDoctor = randomUUID();
    const offlineDoctor = randomUUID();
    const specialtyA = randomUUID();
    const specialtyB = randomUUID();

    beforeAll(async () => {
      await insertSlot(ctx.db, {
        branchId,
        doctorId: busyDoctor,
        specialtyId: specialtyA,
        startsAt: minutesFromNow(60),
      });
      await insertSlot(ctx.db, {
        branchId,
        doctorId: freeDoctor,
        specialtyId: specialtyB,
        startsAt: minutesFromNow(90),
      });
      await insertSlot(ctx.db, {
        branchId,
        doctorId: offlineDoctor,
        startsAt: minutesFromNow(60),
      });
      await ctx.db.query(`INSERT INTO doctor_operational_status (doctor_id, branch_id, state) VALUES ($1, $2, 'OFFLINE')`, [
        offlineDoctor,
        branchId,
      ]);
      for (let i = 0; i < 2; i++) {
        await walkIn({ patientId: randomUUID(), branchId, requestedDoctorId: busyDoctor }, desk([branchId])).expect(201);
      }
    });

    it('picks the active doctor with the fewest waiting tickets, or the one matching the specialty', async () => {
      const res = await walkIn({ patientId: randomUUID(), branchId }, desk([branchId])).expect(201);
      // No specialty requested: the chosen doctor's only specialty today is used (#125).
      expect(res.body.data).toMatchObject({
        branchId,
        requestedDoctorId: null,
        specialtyId: specialtyB,
      });
      expect(res.body.data.queueTicket).toMatchObject({
        doctorId: freeDoctor,
        source: 'WALK_IN',
        priorityScore: 100,
        position: 1,
      });
      const bySpecialty = await walkIn({ patientId: randomUUID(), branchId, specialtyId: specialtyA }, desk([branchId])).expect(
        201,
      );
      expect(bySpecialty.body.data.queueTicket.doctorId).toBe(busyDoctor);
      expect(bySpecialty.body.data.queueTicket.position).toBe(3);
      const appointments = await ctx.db.query(`SELECT count(*)::int AS n FROM appointments WHERE branch_id = $1`, [branchId]);
      expect(appointments.rows[0].n).toBe(0);
    });

    it('leaves the specialty empty when the doctor works in more than one specialty today (#125)', async () => {
      const other = randomUUID();
      const twoSpecialties = randomUUID();
      for (const [specialtyId, minutes] of [
        [specialtyA, 100],
        [specialtyB, 110],
      ] as const) {
        await insertSlot(ctx.db, { branchId: other, doctorId: twoSpecialties, specialtyId, startsAt: minutesFromNow(minutes) });
      }
      const res = await walkIn({ patientId: randomUUID(), branchId: other, requestedDoctorId: twoSpecialties }, desk([other])).expect(
        201,
      );
      expect(res.body.data.specialtyId).toBeNull();
    });

    it('rejects an offline or unscheduled doctor, an empty branch and other branches', async () => {
      const offline = await walkIn(
        { patientId: randomUUID(), branchId, requestedDoctorId: offlineDoctor },
        desk([branchId]),
      ).expect(422);
      expect(offline.body.errors.map((e: { field: string }) => e.field)).toEqual(['requestedDoctorId']);
      await walkIn({ patientId: randomUUID(), branchId, requestedDoctorId: randomUUID() }, desk([branchId])).expect(422);
      const empty = randomUUID();
      await walkIn({ patientId: randomUUID(), branchId: empty }, desk([empty])).expect(422);
      await walkIn({ patientId: randomUUID(), branchId }, desk([randomUUID()])).expect(403);
      await walkIn({ patientId: randomUUID(), branchId, reason: 'r'.repeat(501) }, desk([branchId])).expect(422);
      await http()
        .post('/api/v1/walk-ins')
        .set('Authorization', desk([branchId]))
        .send({ patientId: randomUUID(), branchId })
        .expect(400);
    });

    it('replays the same key and rejects the same key with another payload', async () => {
      const patientId = randomUUID();
      const key = idemKey();
      const auth = desk([branchId]);
      const first = await walkIn({ patientId, branchId, requestedDoctorId: freeDoctor }, auth, key).expect(201);
      const again = await walkIn({ patientId, branchId, requestedDoctorId: freeDoctor }, auth, key).expect(201);
      expect(again.body.data.walkInTicketId).toBe(first.body.data.walkInTicketId);
      expect((await walkIn({ patientId, branchId }, auth, key).expect(409)).body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });
  });
});
