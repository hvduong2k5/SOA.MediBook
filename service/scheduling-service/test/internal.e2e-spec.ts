/*
 * E2E tests for issue #125: service-to-service reads used by Clinical (queue ticket check before an encounter) and
 * Consumer (ADR-001 patient scope). No end-user token. Run ONLY against an empty, disposable database.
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

describe('Internal reads for other services (#125)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const branchId = randomUUID();
  const otherBranch = randomUUID();
  const doctorId = randomUUID();
  const otherDoctor = randomUUID();
  const desk = (branches: string[]) =>
    bearer(ctx.config, { branchIds: branches, permissions: ['queue.checkin', 'queue.walkin.create'] });
  const doctor = (id: string) => bearer(ctx.config, { doctorId: id, permissions: ['queue.call', 'queue.start'] });
  const checkIn = async (appointmentId: string, branch: string) =>
    (
      await http()
        .post('/api/v1/check-ins')
        .set('Authorization', desk([branch]))
        .set('Idempotency-Key', idemKey())
        .send({ appointmentId })
        .expect(201)
    ).body.data.queueTicket as { queueTicketId: string; patientId: string };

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

  describe('GET /api/v1/internal/queue-tickets/:id (Clinical)', () => {
    it('returns status and assigned doctor without a token, unwrapped, through the ticket lifecycle', async () => {
      const a = await insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId: randomUUID(),
        startsAt: minutesFromNow(30),
      });
      const t = await checkIn(a.appointmentId, branchId);
      const read = async () => (await http().get(`/api/v1/internal/queue-tickets/${t.queueTicketId}`).expect(200)).body;

      expect(await read()).toEqual({ queueTicketId: t.queueTicketId, status: 'WAITING', assignedDoctorId: doctorId });
      await http().post('/api/v1/queue-tickets/call-next').set('Authorization', doctor(doctorId)).send({}).expect(200);
      await http()
        .post(`/api/v1/queue-tickets/${t.queueTicketId}/start`)
        .set('Authorization', doctor(doctorId))
        .expect(200);
      expect(await read()).toMatchObject({ status: 'IN_PROGRESS', assignedDoctorId: doctorId });
    });

    it('404 for an unknown ticket, 400 for a malformed id', async () => {
      expect((await http().get(`/api/v1/internal/queue-tickets/${randomUUID()}`).expect(404)).body.code).toBe(
        'RESOURCE_NOT_FOUND',
      );
      await http().get('/api/v1/internal/queue-tickets/not-a-uuid').expect(400);
    });
  });

  describe('GET /api/v1/internal/scope/patients (Consumer ADR-001)', () => {
    const p = {
      booked: randomUUID(), // CONFIRMED appointment with doctorId at branchId
      cancelled: randomUUID(), // CANCELLED appointment with doctorId: out of scope
      checkedIn: randomUUID(), // checked in with doctorId (ticket and appointment)
      otherDoctor: randomUUID(), // appointment with otherDoctor at branchId
      otherBranch: randomUUID(), // appointment with otherDoctor at otherBranch
      walkIn: randomUUID(), // walk-in ticket with doctorId, no appointment
    };
    const scope = (query: Record<string, string | string[]>) =>
      http().get('/api/v1/internal/scope/patients').query(query);

    beforeAll(async () => {
      const at = (minutes: number) => minutesFromNow(minutes);
      await insertAppointment(ctx.db, { branchId, doctorId, patientId: p.booked, startsAt: at(200) });
      await insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId: p.cancelled,
        startsAt: at(210),
        appointmentStatus: 'CANCELLED',
      });
      const c = await insertAppointment(ctx.db, { branchId, doctorId, patientId: p.checkedIn, startsAt: at(60) });
      await checkIn(c.appointmentId, branchId);
      await insertAppointment(ctx.db, { branchId, doctorId: otherDoctor, patientId: p.otherDoctor, startsAt: at(220) });
      await insertAppointment(ctx.db, {
        branchId: otherBranch,
        doctorId: otherDoctor,
        patientId: p.otherBranch,
        startsAt: at(230),
      });
      await insertSlot(ctx.db, { branchId, doctorId, startsAt: at(240) }); // doctor active today
      await http()
        .post('/api/v1/walk-ins')
        .set('Authorization', desk([branchId]))
        .set('Idempotency-Key', idemKey())
        .send({ patientId: p.walkIn, branchId, requestedDoctorId: doctorId })
        .expect(201);
    });

    it("ASSIGNED: the doctor's patients from non-cancelled appointments and queue tickets", async () => {
      const res = await scope({ scope: 'ASSIGNED', doctorId, actorUserId: randomUUID() }).expect(200);
      expect(Object.keys(res.body)).toEqual(['patientIds']);
      expect([...res.body.patientIds].sort()).toEqual(expect.arrayContaining([p.booked, p.checkedIn, p.walkIn]));
      expect(res.body.patientIds).not.toContain(p.cancelled);
      expect(res.body.patientIds).not.toContain(p.otherDoctor);
      expect(res.body.patientIds).not.toContain(p.otherBranch);
      expect(new Set(res.body.patientIds).size).toBe(res.body.patientIds.length);
    });

    it('BRANCH: patients of the given branches; the parameter may repeat', async () => {
      const one = (await scope({ scope: 'BRANCH', branchId }).expect(200)).body.patientIds as string[];
      expect(one).toEqual(expect.arrayContaining([p.booked, p.checkedIn, p.walkIn, p.otherDoctor]));
      expect(one).not.toContain(p.otherBranch);
      expect(one).not.toContain(p.cancelled);
      const both = (await scope({ scope: 'BRANCH', branchId: [branchId, otherBranch] }).expect(200)).body
        .patientIds as string[];
      expect(both).toEqual(expect.arrayContaining([...one, p.otherBranch]));
    });

    it("422 without the doctor or branch (today's Consumer call with only actorUserId), or a bad scope", async () => {
      const assigned = await scope({ scope: 'ASSIGNED', actorUserId: randomUUID() }).expect(422);
      expect(assigned.body.errors.map((e: { field: string }) => e.field)).toEqual(['doctorId']);
      const branch = await scope({ scope: 'BRANCH', actorUserId: randomUUID() }).expect(422);
      expect(branch.body.errors.map((e: { field: string }) => e.field)).toEqual(['branchId']);
      await scope({ scope: 'GLOBAL', doctorId }).expect(422);
      await scope({ scope: 'ASSIGNED', doctorId: 'nope' }).expect(422);
    });
  });
});
