/*
 * E2E tests for issue #30: queue order, call/start/complete, mark-late/no-show, dispatch/transfer/reprioritize,
 * reads with data scope and doctor operational status. Run ONLY against an empty, disposable database.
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

interface Ticket {
  queueTicketId: string;
  appointmentId: string | null;
  doctorId: string;
  roomId: string | null;
  status: string;
  ticketCode: string;
  priorityScore: number;
  checkedInAt: string;
  position: number | null;
  estimatedWaitMinutes: number | null;
}

describe('Queue API (#30)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());
  const post = (path: string, auth: string, body: object = {}) => http().post(path).set('Authorization', auth).send(body);
  const get = (path: string, auth: string) => http().get(path).set('Authorization', auth);

  const desk = (branches: string[], permissions?: string[]) =>
    bearer(ctx.config, {
      branchIds: branches,
      permissions: permissions ?? [
        'queue.checkin',
        'queue.walkin.create',
        'queue.read.all',
        'queue.reprioritize',
        'queue.dispatch',
        'queue.transfer',
      ],
    });
  const doctor = (doctorId: string) =>
    bearer(ctx.config, {
      doctorId,
      permissions: ['queue.call', 'queue.start', 'queue.complete', 'queue.read.assigned', 'doctor.status.manage.self'],
    });
  const patient = (patientId: string) => bearer(ctx.config, { patientId, permissions: ['queue.read.self'] });
  const admin = () =>
    bearer(ctx.config, {
      roles: ['ADMIN'],
      permissions: ['queue.read.all', 'doctor.status.manage.all', 'scheduling.audit.read', 'queue.reprioritize'],
    });

  /** A slot today makes the doctor "active" at the branch (walk-in, dispatch, transfer). */
  const activate = (branchId: string, doctorId: string) =>
    insertSlot(ctx.db, { branchId, doctorId, startsAt: minutesFromNow(120) });
  const checkInAt = async (branchId: string, doctorId: string, minutes: number, patientId = randomUUID()): Promise<Ticket> => {
    const { appointmentId } = await insertAppointment(ctx.db, {
      branchId,
      doctorId,
      patientId,
      startsAt: minutesFromNow(minutes),
    });
    const res = await http()
      .post('/api/v1/check-ins')
      .set('Authorization', desk([branchId]))
      .set('Idempotency-Key', idemKey())
      .send({ appointmentId })
      .expect(201);
    return res.body.data.queueTicket;
  };
  const walkInFor = async (branchId: string, doctorId: string): Promise<Ticket> => {
    const res = await http()
      .post('/api/v1/walk-ins')
      .set('Authorization', desk([branchId]))
      .set('Idempotency-Key', idemKey())
      .send({ patientId: randomUUID(), branchId, requestedDoctorId: doctorId })
      .expect(201);
    return res.body.data.queueTicket;
  };
  const queueOf = async (doctorId: string, branchId: string) =>
    (await get(`/api/v1/queue-tickets?doctorId=${doctorId}`, desk([branchId])).expect(200)).body.data as Ticket[];
  const ticketPath = (t: Ticket, action = '') => `/api/v1/queue-tickets/${t.queueTicketId}${action ? `/${action}` : ''}`;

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

  describe('order, call, start and complete', () => {
    const branchId = randomUUID();
    const doctorId = randomUUID();
    let w1: Ticket, l1: Ticket, a1: Ticket, a2: Ticket, w2: Ticket;

    beforeAll(async () => {
      await activate(branchId, doctorId);
      w1 = await walkInFor(branchId, doctorId);
      l1 = await checkInAt(branchId, doctorId, -5);
      a1 = await checkInAt(branchId, doctorId, 30);
      a2 = await checkInAt(branchId, doctorId, 40);
      w2 = await walkInFor(branchId, doctorId);
    });

    it('orders 300/200/100 then by check-in time, with position and estimated wait', async () => {
      const q = await queueOf(doctorId, branchId);
      expect(q.map((t) => [t.queueTicketId, t.priorityScore, t.position, t.estimatedWaitMinutes])).toEqual([
        [a1.queueTicketId, 300, 1, 0],
        [a2.queueTicketId, 300, 2, 10],
        [l1.queueTicketId, 200, 3, 20],
        [w1.queueTicketId, 100, 4, 30],
        [w2.queueTicketId, 100, 5, 40],
      ]);
      expect(q.map((t) => t.ticketCode)).toEqual(['A003', 'A004', 'A002', 'W001', 'W005']);
    });

    it('breaks ties by checkedInAt, then by ticketNumber', async () => {
      const at = new Date(Date.parse(w1.checkedInAt) - 60_000).toISOString();
      await ctx.db.query(`UPDATE queue_tickets SET checked_in_at = $2 WHERE queue_ticket_id = $1`, [w2.queueTicketId, at]);
      let q = await queueOf(doctorId, branchId);
      expect(q.slice(3).map((t) => t.queueTicketId)).toEqual([w2.queueTicketId, w1.queueTicketId]);
      await ctx.db.query(`UPDATE queue_tickets SET checked_in_at = $2 WHERE queue_ticket_id = $1`, [w1.queueTicketId, at]);
      q = await queueOf(doctorId, branchId);
      expect(q.slice(3).map((t) => t.queueTicketId)).toEqual([w1.queueTicketId, w2.queueTicketId]);
    });

    it('calling a ticket that is not at the head conflicts, even for an idle doctor', async () => {
      expect((await post(ticketPath(l1, 'call'), doctor(doctorId)).expect(409)).body.code).toBe('QUEUE_ORDER_CONFLICT');
      const l = await ctx.db.query(`SELECT status FROM queue_tickets WHERE queue_ticket_id = $1`, [l1.queueTicketId]);
      expect(l.rows[0].status).toBe('WAITING');
    });

    it('call-next takes the head; a second call or calling another ticket conflicts', async () => {
      const res = await post('/api/v1/queue-tickets/call-next', doctor(doctorId)).expect(200);
      expect(res.body.data).toMatchObject({
        queueTicketId: a1.queueTicketId,
        status: 'CALLED',
        position: null,
        estimatedWaitMinutes: null,
      });
      expect(res.body.data.calledAt).not.toBeNull();
      const q = await queueOf(doctorId, branchId);
      expect(q.find((t) => t.queueTicketId === a2.queueTicketId)).toMatchObject({ position: 1, estimatedWaitMinutes: 10 });

      expect((await post('/api/v1/queue-tickets/call-next', doctor(doctorId)).expect(409)).body.code).toBe(
        'QUEUE_ORDER_CONFLICT',
      );
      expect((await post(ticketPath(a2, 'call'), doctor(doctorId)).expect(409)).body.code).toBe('QUEUE_ORDER_CONFLICT');
      await post(ticketPath(a1, 'call'), doctor(doctorId)).expect(200); // Recall of the CALLED ticket.
      const status = await get(`/api/v1/doctors/${doctorId}/operational-status`, doctor(doctorId)).expect(200);
      expect(status.body.data).toMatchObject({
        state: 'BUSY',
        currentQueueTicketId: a1.queueTicketId,
        branchId,
      });
    });

    it('rejects wrong transitions, other doctors and missing claims', async () => {
      expect((await post(ticketPath(a2, 'start'), doctor(doctorId)).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      expect((await post(ticketPath(a1, 'complete'), doctor(doctorId)).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      await post(ticketPath(a1, 'start'), doctor(randomUUID())).expect(404);
      await post(ticketPath(a1, 'start'), bearer(ctx.config, { permissions: ['queue.start'] })).expect(403);
      await post(ticketPath(a1, 'start'), bearer(ctx.config, { doctorId, permissions: ['queue.call'] })).expect(403);
      await post(`/api/v1/queue-tickets/${randomUUID()}/start`, doctor(doctorId)).expect(404);
      await post('/api/v1/queue-tickets/not-a-uuid/start', doctor(doctorId)).expect(400);
      await post('/api/v1/queue-tickets/call-next', doctor(doctorId)).set('Authorization', '').expect(401);
    });

    it('starts and completes: appointment COMPLETED, doctor back to AVAILABLE, next call works', async () => {
      const started = await post(ticketPath(a1, 'start'), doctor(doctorId)).expect(200);
      expect(started.body.data).toMatchObject({ status: 'IN_PROGRESS' });
      const done = await post(ticketPath(a1, 'complete'), doctor(doctorId)).expect(200);
      expect(done.body.data).toMatchObject({
        status: 'COMPLETED',
        position: null,
      });
      expect(done.body.data.completedAt).not.toBeNull();
      const a = await ctx.db.query(`SELECT status, started_at, completed_at FROM appointments WHERE appointment_id = $1`, [
        a1.appointmentId,
      ]);
      expect(a.rows[0].status).toBe('COMPLETED');
      expect(a.rows[0].started_at).not.toBeNull();
      const h = await ctx.db.query(
        `SELECT action_code FROM appointment_status_history WHERE appointment_id = $1 ORDER BY occurred_at, action_code`,
        [a1.appointmentId],
      );
      expect(h.rows.map((r) => r.action_code)).toEqual(['CHECKED_IN', 'COMPLETED']);
      const ci = await ctx.db.query(`SELECT status FROM check_ins WHERE queue_ticket_id = $1`, [a1.queueTicketId]);
      expect(ci.rows[0].status).toBe('COMPLETED');
      const status = await get(`/api/v1/doctors/${doctorId}/operational-status`, doctor(doctorId)).expect(200);
      expect(status.body.data).toMatchObject({
        state: 'AVAILABLE',
        currentQueueTicketId: null,
      });

      const next = await post('/api/v1/queue-tickets/call-next', doctor(doctorId)).expect(200);
      expect(next.body.data.queueTicketId).toBe(a2.queueTicketId);
    });

    it('lists events and assignments with paging and sort', async () => {
      const events = await get(`${ticketPath(a1, 'events')}?size=2&sort=occurredAt,desc`, doctor(doctorId)).expect(200);
      expect(events.body.meta).toMatchObject({
        page: 0,
        size: 2,
        totalElements: 5,
        totalPages: 3,
      });
      expect(events.body.data.map((e: { eventType: string }) => e.eventType)).toEqual(['COMPLETED', 'STARTED']);
      const all = await get(ticketPath(a1, 'events'), desk([branchId])).expect(200);
      expect(all.body.data.map((e: { eventType: string }) => e.eventType)).toEqual([
        'CHECKED_IN',
        'CALLED',
        'RECALLED',
        'STARTED',
        'COMPLETED',
      ]);
      expect(all.body.data[3]).toMatchObject({
        fromStatus: 'CALLED',
        toStatus: 'IN_PROGRESS',
        queueTicketId: a1.queueTicketId,
      });
      const assignments = await get(ticketPath(a1, 'assignments'), admin()).expect(200);
      expect(assignments.body.data).toEqual([expect.objectContaining({ doctorId, unassignedAt: null })]);
      await get(ticketPath(a1, 'events'), doctor(randomUUID())).expect(404);
      await get(`${ticketPath(a1, 'events')}?sort=foo`, doctor(doctorId)).expect(422);
    });

    it('call-next on an empty queue conflicts', async () => {
      const lonely = randomUUID();
      expect((await post('/api/v1/queue-tickets/call-next', doctor(lonely)).expect(409)).body.code).toBe('QUEUE_ORDER_CONFLICT');
    });
  });

  describe('mark-late and mark-no-show', () => {
    const branchId = randomUUID();
    const doctorId = randomUUID();

    beforeAll(() => activate(branchId, doctorId));

    it('marks a ticket LATE with priority 200 inside the grace period, 422 after it', async () => {
      const t = await checkInAt(branchId, doctorId, 30);
      const res = await post(ticketPath(t, 'mark-late'), desk([branchId]), {
        reason: 'Chưa có mặt',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'LATE',
        priorityScore: 200,
      });
      const audit = await ctx.db.query(`SELECT action, detail FROM scheduling_audit_logs WHERE resource_id = $1`, [
        t.queueTicketId,
      ]);
      expect(audit.rows).toEqual([
        {
          action: 'QUEUE_TICKET_MARKED_LATE',
          detail: {
            before: { status: 'WAITING', priorityScore: 300 },
            after: { status: 'LATE', priorityScore: 200 },
          },
        },
      ]);

      const past = await checkInAt(branchId, doctorId, 45);
      await ctx.db.query(`UPDATE appointments SET scheduled_at = now() - interval '30 minutes' WHERE appointment_id = $1`, [
        past.appointmentId,
      ]);
      expect((await post(ticketPath(past, 'mark-late'), desk([branchId])).expect(422)).body.code).toBe('GRACE_PERIOD_EXCEEDED');

      const walk = await walkInFor(branchId, doctorId);
      expect((await post(ticketPath(walk, 'mark-late'), desk([branchId])).expect(409)).body.code).toBe(
        'INVALID_STATE_TRANSITION',
      );
      await post(ticketPath(t, 'mark-late'), desk([randomUUID()])).expect(404);
      await post(ticketPath(t, 'mark-late'), desk([branchId], ['queue.read.all'])).expect(403);
    });

    it('marks NO_SHOW: appointment EXPIRED with NO_SHOW history, doctor released', async () => {
      await ctx.db.query(`UPDATE queue_tickets SET status = 'COMPLETED' WHERE doctor_id = $1`, [doctorId]);
      const t = await checkInAt(branchId, doctorId, 20);
      await post(ticketPath(t, 'call'), doctor(doctorId)).expect(200);
      const res = await post(ticketPath(t, 'mark-no-show'), desk([branchId]), {
        reason: 'Không đến',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'NO_SHOW',
        position: null,
      });
      const a = await ctx.db.query(`SELECT status FROM appointments WHERE appointment_id = $1`, [t.appointmentId]);
      expect(a.rows[0].status).toBe('EXPIRED');
      const h = await ctx.db.query(
        `SELECT action_code, to_status, reason FROM appointment_status_history WHERE appointment_id = $1 AND action_code = 'NO_SHOW'`,
        [t.appointmentId],
      );
      expect(h.rows).toEqual([{ action_code: 'NO_SHOW', to_status: 'EXPIRED', reason: 'Không đến' }]);
      const status = await get(`/api/v1/doctors/${doctorId}/operational-status`, doctor(doctorId)).expect(200);
      expect(status.body.data).toMatchObject({
        state: 'AVAILABLE',
        currentQueueTicketId: null,
      });
      expect((await post(ticketPath(t, 'mark-no-show'), desk([branchId])).expect(409)).body.code).toBe(
        'INVALID_STATE_TRANSITION',
      );
    });
  });

  describe('dispatch, transfer and reprioritize', () => {
    const branchId = randomUUID();
    const d1 = randomUUID();
    const d2 = randomUUID();
    const roomId = randomUUID();
    let w: Ticket;

    beforeAll(async () => {
      await activate(branchId, d1);
      await activate(branchId, d2);
      w = await walkInFor(branchId, d1);
    });

    it('transfers keeping checkedInAt and priority, with history and assignments', async () => {
      const res = await post(ticketPath(w, 'transfer'), desk([branchId]), {
        toDoctorId: d2,
        reason: 'Bác sĩ bận',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        doctorId: d2,
        status: 'WAITING',
        priorityScore: 100,
        checkedInAt: w.checkedInAt,
        position: 1,
      });
      const transfers = await get(`/api/v1/queue-transfer-histories?branchId=${branchId}`, desk([branchId])).expect(200);
      expect(transfers.body.data).toEqual([
        expect.objectContaining({
          queueTicketId: w.queueTicketId,
          branchId,
          fromDoctorId: d1,
          toDoctorId: d2,
          reason: 'Bác sĩ bận',
        }),
      ]);
      expect(transfers.body.meta.totalElements).toBe(1);
      const byTicket = await get(`/api/v1/queue-transfer-histories?queueTicketId=${randomUUID()}`, admin()).expect(200);
      expect(byTicket.body.data).toEqual([]);
      await get(`/api/v1/queue-transfer-histories?branchId=${randomUUID()}`, desk([branchId])).expect(403);
      const assignments = await get(ticketPath(w, 'assignments'), desk([branchId])).expect(200);
      expect(
        assignments.body.data.map((a: { doctorId: string; unassignedAt: string | null; reason: string | null }) => [
          a.doctorId,
          a.unassignedAt === null,
          a.reason,
        ]),
      ).toEqual([
        [d1, false, null],
        [d2, true, 'Bác sĩ bận'],
      ]);
      const audit = await ctx.db.query(`SELECT action FROM scheduling_audit_logs WHERE resource_id = $1`, [w.queueTicketId]);
      expect(audit.rows.map((r) => r.action)).toEqual(['QUEUE_TICKET_TRANSFERRED']);

      await post(ticketPath(w, 'transfer'), desk([branchId]), {
        toDoctorId: d2,
        reason: 'x',
      }).expect(422);
      await post(ticketPath(w, 'transfer'), desk([branchId]), {
        toDoctorId: randomUUID(),
        reason: 'x',
      }).expect(422);
      await post(ticketPath(w, 'transfer'), desk([branchId]), {
        toDoctorId: d1,
      }).expect(422);
      await post(ticketPath(w, 'transfer'), desk([branchId], ['queue.read.all']), { toDoctorId: d1, reason: 'x' }).expect(403);
    });

    it('dispatches to a doctor and room', async () => {
      const res = await post(ticketPath(w, 'dispatch'), desk([branchId]), {
        doctorId: d1,
        roomId,
      }).expect(200);
      expect(res.body.data).toMatchObject({
        doctorId: d1,
        roomId,
        checkedInAt: w.checkedInAt,
      });
      const assignments = await get(ticketPath(w, 'assignments'), desk([branchId])).expect(200);
      expect(assignments.body.data).toHaveLength(3);
      expect(assignments.body.data[2]).toMatchObject({
        doctorId: d1,
        roomId,
        unassignedAt: null,
      });
      await post(ticketPath(w, 'dispatch'), desk([branchId]), {
        doctorId: d1,
        roomId,
      }).expect(422);
      await post(ticketPath(w, 'dispatch'), desk([branchId]), {
        doctorId: randomUUID(),
      }).expect(422);
      await post(ticketPath(w, 'dispatch'), desk([randomUUID()]), {
        doctorId: d2,
      }).expect(404);
    });

    it('reprioritizes with an audit trail', async () => {
      const res = await post(ticketPath(w, 'reprioritize'), desk([branchId]), {
        priorityScore: 500,
        reason: 'Cấp cứu',
      }).expect(200);
      expect(res.body.data.priorityScore).toBe(500);
      const audit = await ctx.db.query(
        `SELECT detail FROM scheduling_audit_logs WHERE resource_id = $1 AND action = 'QUEUE_TICKET_REPRIORITIZED'`,
        [w.queueTicketId],
      );
      expect(audit.rows[0].detail).toEqual({
        before: { priorityScore: 100 },
        after: { priorityScore: 500 },
        reason: 'Cấp cứu',
      });
      await post(ticketPath(w, 'reprioritize'), desk([branchId]), {
        priorityScore: 500,
        reason: 'x',
      }).expect(422);
      await post(ticketPath(w, 'reprioritize'), desk([branchId]), {
        priorityScore: 1001,
        reason: 'x',
      }).expect(422);
      await post(ticketPath(w, 'reprioritize'), desk([branchId]), {
        priorityScore: 400,
      }).expect(422);
    });

    it('refuses to move or reprioritize a finished ticket', async () => {
      const x = await walkInFor(branchId, d2);
      await post('/api/v1/queue-tickets/call-next', doctor(d2)).expect(200);
      await post(ticketPath(x, 'start'), doctor(d2)).expect(200);
      await post(ticketPath(x, 'complete'), doctor(d2)).expect(200);
      for (const [action, body] of [
        ['reprioritize', { priorityScore: 900, reason: 'x' }],
        ['dispatch', { doctorId: d1 }],
        ['transfer', { toDoctorId: d1, reason: 'x' }],
        ['mark-no-show', {}],
      ] as const) {
        expect((await post(ticketPath(x, action), desk([branchId]), body).expect(409)).body.code).toBe(
          'INVALID_STATE_TRANSITION',
        );
      }
    });
  });

  describe('reads and data scope', () => {
    const branchId = randomUUID();
    const d1 = randomUUID();
    const d2 = randomUUID();
    const p1 = randomUUID();
    let mine: Ticket, other: Ticket;

    beforeAll(async () => {
      mine = await checkInAt(branchId, d1, 30, p1);
      other = await checkInAt(branchId, d2, 30);
    });

    it('lets a patient see only their own tickets', async () => {
      const me = await get('/api/v1/queue-tickets/me', patient(p1)).expect(200);
      expect(me.body.data.map((t: Ticket) => t.queueTicketId)).toEqual([mine.queueTicketId]);
      expect(me.body.data[0]).toMatchObject({
        position: 1,
        estimatedWaitMinutes: 0,
      });
      expect(me.body.meta.totalElements).toBe(1);
      await get(ticketPath(mine), patient(p1)).expect(200);
      await get(ticketPath(other), patient(p1)).expect(404);
      await get('/api/v1/queue-tickets/me', bearer(ctx.config, { permissions: ['queue.read.self'] })).expect(403);
      await get('/api/v1/queue-tickets/me', doctor(d1)).expect(403);
      const none = await get('/api/v1/queue-tickets/me?status=COMPLETED', patient(p1)).expect(200);
      expect(none.body.data).toEqual([]);
    });

    it('lets a doctor see their own queue, the branch desk its branch, admin everything', async () => {
      const list = await get('/api/v1/queue-tickets', doctor(d1)).expect(200);
      expect(list.body.data.map((t: Ticket) => t.queueTicketId)).toEqual([mine.queueTicketId]);
      await get(ticketPath(other), doctor(d1)).expect(404);
      await get(ticketPath(mine), doctor(d1)).expect(200);
      await get(ticketPath(mine), desk([randomUUID()])).expect(404);
      await get(ticketPath(mine), admin()).expect(200);
      const branchList = await get(`/api/v1/queue-tickets?branchId=${branchId}`, desk([branchId])).expect(200);
      expect(branchList.body.meta.totalElements).toBe(2);
      await get(`/api/v1/queue-tickets?branchId=${randomUUID()}`, desk([branchId])).expect(403);
      await get('/api/v1/queue-tickets', bearer(ctx.config, { permissions: ['queue.read.all'] })).expect(403);
      await get('/api/v1/queue-tickets', patient(p1)).expect(403);
      await get('/api/v1/queue-tickets?sort=scheduledAt,desc', desk([branchId])).expect(422);
      await get('/api/v1/queue-tickets?date=2020-01-01', desk([branchId]))
        .expect(200)
        .expect((r) => expect(r.body.data).toEqual([]));
    });

    it('lists check-ins of the day with their tickets', async () => {
      const res = await get(`/api/v1/check-ins?branchId=${branchId}&sort=checkedInAt,desc`, desk([branchId])).expect(200);
      expect(res.body.data.map((c: { queueTicket: Ticket }) => c.queueTicket.queueTicketId)).toEqual([
        other.queueTicketId,
        mine.queueTicketId,
      ]);
      expect(res.body.data[0]).toMatchObject({
        arrivalType: 'ON_TIME',
        checkInMethod: 'RECEPTION',
      });
      const byDoctor = await get('/api/v1/check-ins', doctor(d1)).expect(200);
      expect(byDoctor.body.data.map((c: { appointmentId: string }) => c.appointmentId)).toEqual([mine.appointmentId]);
      await get('/api/v1/check-ins', patient(p1)).expect(403);
    });
  });

  describe('doctor operational status', () => {
    const branchId = randomUUID();
    const doctorId = randomUUID();
    const roomId = randomUUID();

    beforeAll(() => activate(branchId, doctorId));

    it('is 404 before it is set; a doctor sets their own, admin sets anyone', async () => {
      await get(`/api/v1/doctors/${doctorId}/operational-status`, doctor(doctorId)).expect(404);
      const res = await http()
        .put(`/api/v1/doctors/${doctorId}/operational-status`)
        .set('Authorization', doctor(doctorId))
        .send({ state: 'AVAILABLE', roomId, note: 'Phòng 2' })
        .expect(200);
      expect(res.body.data).toMatchObject({
        doctorId,
        branchId,
        roomId,
        state: 'AVAILABLE',
        note: 'Phòng 2',
        currentQueueTicketId: null,
      });
      await get(`/api/v1/doctors/${doctorId}/operational-status`, desk([branchId])).expect(200);
      await get(`/api/v1/doctors/${doctorId}/operational-status`, desk([randomUUID()])).expect(404);
      await http()
        .put(`/api/v1/doctors/${randomUUID()}/operational-status`)
        .set('Authorization', doctor(doctorId))
        .send({ state: 'OFFLINE' })
        .expect(403);
      await http()
        .put(`/api/v1/doctors/${doctorId}/operational-status`)
        .set('Authorization', admin())
        .send({ state: 'OFFLINE' })
        .expect(200);
      await http()
        .put(`/api/v1/doctors/${randomUUID()}/operational-status`)
        .set('Authorization', admin())
        .send({ state: 'OFFLINE' })
        .expect(404);
      await http()
        .put(`/api/v1/doctors/${doctorId}/operational-status`)
        .set('Authorization', admin())
        .send({ state: 'SLEEPING' })
        .expect(422);
    });

    it('ON_BREAK blocks call-next; a doctor in a visit can only be BUSY', async () => {
      const set = (state: string) =>
        http().put(`/api/v1/doctors/${doctorId}/operational-status`).set('Authorization', doctor(doctorId)).send({ state });
      await set('ON_BREAK').expect(200);
      await http() // An ON_BREAK doctor takes no walk-ins.
        .post('/api/v1/walk-ins')
        .set('Authorization', desk([branchId]))
        .set('Idempotency-Key', idemKey())
        .send({
          patientId: randomUUID(),
          branchId,
          requestedDoctorId: doctorId,
        })
        .expect(422);
      await set('AVAILABLE').expect(200);
      const ticket = await walkInFor(branchId, doctorId);
      await set('ON_BREAK').expect(200);
      expect((await post('/api/v1/queue-tickets/call-next', doctor(doctorId)).expect(409)).body.code).toBe(
        'INVALID_STATE_TRANSITION',
      );
      await set('AVAILABLE').expect(200);
      await post('/api/v1/queue-tickets/call-next', doctor(doctorId)).expect(200);
      await post(ticketPath(ticket, 'start'), doctor(doctorId)).expect(200);
      expect((await set('ON_BREAK').expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      await set('BUSY').expect(200);
    });
  });
});

describe('Queue rate limiting (#30)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    process.env.RATE_LIMIT_MAX = '2';
    ctx = await startApp();
  });
  afterAll(async () => {
    delete process.env.RATE_LIMIT_MAX;
    await ctx.app.close();
  });

  it('returns 429 after the limit on queue reads', async () => {
    const auth = bearer(ctx.config, {
      patientId: randomUUID(),
      permissions: ['queue.read.self'],
    });
    for (let i = 0; i < 2; i += 1)
      await request(ctx.app.getHttpServer()).get('/api/v1/queue-tickets/me').set('Authorization', auth);
    const res = await request(ctx.app.getHttpServer()).get('/api/v1/queue-tickets/me').set('Authorization', auth).expect(429);
    expect(res.body.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
