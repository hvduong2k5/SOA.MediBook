/*
 * E2E tests for issue #120: appointments left on slots closed by a doctor schedule change (list, resolve, auto-resolve).
 * Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { bearer, daysFromNow, insertAppointment, insertSlot, startApp, TestContext, upsertBookingPolicy } from './helpers';

const ITEM_FIELDS = [
  'affectedId',
  'appointmentId',
  'branchId',
  'changeType',
  'detectedAt',
  'doctorId',
  'resolvedAt',
  'scheduleId',
  'scheduledAt',
];

describe('Schedule-affected appointments API (#120)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const receptionist = (branchIds: string[]) =>
    bearer(ctx.config, { branchIds, permissions: ['appointment.read.all', 'appointment.manage'] });
  const admin = () => bearer(ctx.config, { roles: ['ADMIN'], permissions: ['appointment.read.all', 'appointment.manage'] });
  const readOnly = (branchIds: string[]) => bearer(ctx.config, { branchIds, permissions: ['appointment.read.all'] });

  const list = (auth: string, query: object = {}) =>
    http().get('/api/v1/affected-appointments').set('Authorization', auth).query(query);
  const resolve = (id: string, auth: string) =>
    http().post(`/api/v1/affected-appointments/${id}/resolve`).set('Authorization', auth).send();

  let minute = 0;
  /** An appointment `days` ahead on a fresh slot, listed as affected by `scheduleId`, detected `detectedMinutesAgo` ago. */
  const affected = async (o: {
    branchId: string;
    doctorId?: string;
    days?: number;
    detectedMinutesAgo?: number;
    changeType?: string;
    scheduleId?: string;
  }) => {
    minute += 15;
    const doctorId = o.doctorId ?? randomUUID();
    const { appointmentId, slotId } = await insertAppointment(ctx.db, {
      branchId: o.branchId,
      doctorId,
      patientId: randomUUID(),
      startsAt: daysFromNow(o.days ?? 3, minute),
    });
    const r = await ctx.db.query<{ affected_id: string }>(
      `INSERT INTO schedule_affected_appointments (appointment_id, schedule_id, branch_id, doctor_id, change_type, detected_at)
       VALUES ($1, $2, $3, $4, $5, now() - make_interval(mins => $6)) RETURNING affected_id`,
      [appointmentId, o.scheduleId ?? randomUUID(), o.branchId, doctorId, o.changeType ?? 'CANCELLED', o.detectedMinutesAgo ?? 0],
    );
    return { affectedId: r.rows[0].affected_id, appointmentId, slotId, doctorId };
  };
  const resolvedAt = async (affectedId: string) =>
    (await ctx.db.query(`SELECT resolved_at FROM schedule_affected_appointments WHERE affected_id = $1`, [affectedId])).rows[0]
      .resolved_at as Date | null;

  beforeAll(async () => {
    ctx = await startApp();
  });
  beforeEach(async () => {
    await upsertBookingPolicy(ctx.db);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('GET /api/v1/affected-appointments', () => {
    it('lists the branch rows, newest detection first, with the contract fields', async () => {
      const branchId = randomUUID();
      const scheduleId = randomUUID();
      const older = await affected({ branchId, scheduleId, detectedMinutesAgo: 30, changeType: 'LEAVE_APPROVED' });
      const newer = await affected({ branchId, scheduleId, detectedMinutesAgo: 5 });
      await affected({ branchId: randomUUID() }); // another branch: out of scope

      const res = await list(receptionist([branchId])).expect(200);
      expect(res.body.meta).toEqual({ page: 0, size: 20, totalElements: 2, totalPages: 1 });
      expect(res.body.data.map((i: { affectedId: string }) => i.affectedId)).toEqual([newer.affectedId, older.affectedId]);
      const item = res.body.data[1];
      expect(Object.keys(item).sort()).toEqual(ITEM_FIELDS);
      expect(item).toMatchObject({
        appointmentId: older.appointmentId,
        scheduleId,
        branchId,
        doctorId: older.doctorId,
        changeType: 'LEAVE_APPROVED',
        resolvedAt: null,
      });
      const slot = await ctx.db.query(`SELECT starts_at FROM slots WHERE slot_id = $1`, [older.slotId]);
      expect(item.scheduledAt).toBe(slot.rows[0].starts_at.toISOString());
      expect(Date.parse(item.detectedAt)).toBeLessThan(Date.parse(res.body.data[0].detectedAt));

      const asc = await list(receptionist([branchId]), { sort: 'detectedAt,asc' }).expect(200);
      expect(asc.body.data.map((i: { affectedId: string }) => i.affectedId)).toEqual([older.affectedId, newer.affectedId]);
      const paged = await list(receptionist([branchId]), { page: 1, size: 1 }).expect(200);
      expect(paged.body.data.map((i: { affectedId: string }) => i.affectedId)).toEqual([older.affectedId]);
      expect(paged.body.meta).toEqual({ page: 1, size: 1, totalElements: 2, totalPages: 2 });
    });

    it('filters by resolved, doctorId and the local date of the appointment', async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      const open = await affected({ branchId, doctorId, days: 3 });
      const done = await affected({ branchId, doctorId, days: 5 });
      const otherDoctor = await affected({ branchId, days: 3 });
      await ctx.db.query(`UPDATE schedule_affected_appointments SET resolved_at = now() WHERE affected_id = $1`, [done.affectedId]);
      const ids = async (query: object) =>
        ((await list(receptionist([branchId]), query).expect(200)).body.data as { affectedId: string }[])
          .map((i) => i.affectedId)
          .sort();

      expect(await ids({ resolved: 'false' })).toEqual([open.affectedId, otherDoctor.affectedId].sort());
      expect(await ids({ resolved: 'true' })).toEqual([done.affectedId]);
      expect(await ids({ doctorId })).toEqual([open.affectedId, done.affectedId].sort());
      const day = (n: number) => daysFromNow(n).slice(0, 10); // 08:00 local is the same calendar date in UTC
      expect(await ids({ fromDate: day(4) })).toEqual([done.affectedId]);
      expect(await ids({ toDate: day(3) })).toEqual([open.affectedId, otherDoctor.affectedId].sort());
      expect(await ids({ fromDate: day(3), toDate: day(5), doctorId, resolved: 'false' })).toEqual([open.affectedId]);
      expect(await ids({ fromDate: day(6) })).toEqual([]);
    });

    it('filters by the clinic-local date, not the UTC date', async () => {
      const branchId = randomUUID();
      // 00:30 local is still the previous day in UTC whenever the clinic is ahead of UTC (Asia/Ho_Chi_Minh: 17:30 UTC).
      const { appointmentId } = await insertAppointment(ctx.db, {
        branchId,
        patientId: randomUUID(),
        startsAt: daysFromNow(9, -450),
      });
      await ctx.db.query(
        `INSERT INTO schedule_affected_appointments (appointment_id, schedule_id, branch_id, doctor_id, change_type)
         SELECT appointment_id, $2, branch_id, doctor_id, 'CANCELLED' FROM appointments WHERE appointment_id = $1`,
        [appointmentId, randomUUID()],
      );
      const day = (n: number) => daysFromNow(n).slice(0, 10);
      const found = async (query: object) =>
        ((await list(receptionist([branchId]), query).expect(200)).body.data as { appointmentId: string }[]).map((i) => i.appointmentId);
      expect(await found({ fromDate: day(9), toDate: day(9) })).toEqual([appointmentId]);
      expect(await found({ toDate: day(8) })).toEqual([]);
    });

    it('returns an empty page when nothing is affected', async () => {
      const res = await list(receptionist([randomUUID()])).expect(200);
      expect(res.body).toMatchObject({ data: [], meta: { page: 0, size: 20, totalElements: 0, totalPages: 0 } });
    });

    it('lets an admin see every branch (GLOBAL)', async () => {
      const doctorId = randomUUID();
      const a = await affected({ branchId: randomUUID(), doctorId });
      const b = await affected({ branchId: randomUUID(), doctorId });
      const res = await list(admin(), { doctorId }).expect(200);
      expect(res.body.data.map((i: { affectedId: string }) => i.affectedId).sort()).toEqual([a.affectedId, b.affectedId].sort());
    });

    it('rejects callers outside their scope and invalid queries', async () => {
      const branchId = randomUUID();
      await http().get('/api/v1/affected-appointments').expect(401);
      expect((await list(receptionist([branchId]), { branchId: randomUUID() }).expect(403)).body.code).toBe(
        'INSUFFICIENT_PERMISSION',
      );
      await list(bearer(ctx.config, { permissions: ['appointment.read.all'] })).expect(403); // no branchIds claim
      await list(bearer(ctx.config, { branchIds: [branchId], permissions: ['appointment.read.self'] })).expect(403);

      const field = async (query: object) => (await list(receptionist([branchId]), query).expect(422)).body.errors[0].field;
      expect(await field({ fromDate: '2026-12-10', toDate: '2026-12-09' })).toBe('toDate');
      expect(await field({ fromDate: '2026-12-10T00:00:00Z' })).toBe('fromDate');
      expect(await field({ resolved: 'yes' })).toBe('resolved');
      expect(await field({ sort: 'scheduledAt,asc' })).toBe('sort');
      expect(await field({ size: 101 })).toBe('size');
    });
  });

  describe('POST /api/v1/affected-appointments/{affectedId}/resolve', () => {
    it('marks the row resolved once; a repeat call returns the same resolvedAt', async () => {
      const branchId = randomUUID();
      const row = await affected({ branchId });
      const first = await resolve(row.affectedId, receptionist([branchId])).expect(200);
      expect(Object.keys(first.body.data).sort()).toEqual(ITEM_FIELDS);
      expect(first.body.data).toMatchObject({ affectedId: row.affectedId, appointmentId: row.appointmentId });
      expect(first.body.data.resolvedAt).toBe((await resolvedAt(row.affectedId))!.toISOString());

      const again = await resolve(row.affectedId, admin()).expect(200);
      expect(again.body.data.resolvedAt).toBe(first.body.data.resolvedAt);
      const appointment = await ctx.db.query(`SELECT status FROM appointments WHERE appointment_id = $1`, [row.appointmentId]);
      expect(appointment.rows[0].status).toBe('CONFIRMED'); // resolving does not touch the appointment
    });

    it('hides rows of other branches and unknown ids (404); needs appointment.manage (403)', async () => {
      const branchId = randomUUID();
      const row = await affected({ branchId });
      expect((await resolve(row.affectedId, receptionist([randomUUID()])).expect(404)).body.code).toBe('RESOURCE_NOT_FOUND');
      await resolve(randomUUID(), receptionist([branchId])).expect(404);
      await resolve(row.affectedId, readOnly([branchId])).expect(403);
      await resolve('not-a-uuid', receptionist([branchId])).expect(400);
      expect(await resolvedAt(row.affectedId)).toBeNull();
    });
  });

  describe('auto-resolve when the desk acts on the appointment', () => {
    it('cancelling the appointment resolves its open rows', async () => {
      const branchId = randomUUID();
      const row = await affected({ branchId });
      const untouched = await affected({ branchId });
      await http()
        .post(`/api/v1/appointments/${row.appointmentId}/cancel`)
        .set('Authorization', receptionist([branchId]))
        .send({ reason: 'Bác sĩ nghỉ' })
        .expect(200);
      expect(await resolvedAt(row.affectedId)).toBeInstanceOf(Date);
      expect(await resolvedAt(untouched.affectedId)).toBeNull();
    });

    it('rescheduling the appointment resolves its open rows and keeps an earlier resolvedAt', async () => {
      const branchId = randomUUID();
      const row = await affected({ branchId });
      const earlier = await ctx.db.query<{ affected_id: string; resolved_at: Date }>(
        `INSERT INTO schedule_affected_appointments (appointment_id, schedule_id, branch_id, doctor_id, change_type, resolved_at)
         VALUES ($1, $2, $3, $4, 'UPDATED', now() - interval '1 day') RETURNING affected_id, resolved_at`,
        [row.appointmentId, randomUUID(), branchId, row.doctorId],
      );
      minute += 15;
      const newSlotId = await insertSlot(ctx.db, { branchId, startsAt: daysFromNow(4, minute) });
      await http()
        .post(`/api/v1/appointments/${row.appointmentId}/reschedule`)
        .set('Authorization', receptionist([branchId]))
        .send({ newSlotId })
        .expect(200);
      expect(await resolvedAt(row.affectedId)).toBeInstanceOf(Date);
      expect(await resolvedAt(earlier.rows[0].affected_id)).toEqual(earlier.rows[0].resolved_at);
    });
  });
});
