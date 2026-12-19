/*
 * E2E tests for issue #32: appointment and queue changes write their event to outbox_events in the same
 * transaction (envelope, routing key, aggregateVersion, correlationId). Run ONLY against an empty, disposable database.
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import {
  bearer,
  daysFromNow,
  idemKey,
  insertAppointment,
  insertSlot,
  minutesFromNow,
  noonTimezone,
  outboxFor,
  startApp,
  TestContext,
  upsertBookingPolicy,
  upsertQueuePolicy,
} from './helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('Outbox events (#32)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const branchId = randomUUID();
  const doctorId = randomUUID();
  const specialtyId = randomUUID();
  const deskUser = randomUUID();

  const desk = () =>
    bearer(ctx.config, {
      sub: deskUser,
      branchIds: [branchId],
      permissions: [
        'appointment.create.on_behalf',
        'appointment.read.all',
        'appointment.manage',
        'queue.checkin',
        'queue.walkin.create',
        'queue.read.all',
        'queue.reprioritize',
        'queue.dispatch',
        'queue.transfer',
      ],
    });
  const doctor = (id: string) =>
    bearer(ctx.config, {
      doctorId: id,
      permissions: ['queue.call', 'queue.start', 'queue.complete', 'queue.read.assigned', 'doctor.status.manage.self'],
    });

  let minute = 0;
  const futureSlot = () => {
    minute += 15;
    return insertSlot(ctx.db, { branchId, doctorId, specialtyId, startsAt: daysFromNow(3, minute) });
  };
  const book = async (slotId: string, traceId?: string) => {
    const req = http().post('/api/v1/appointments').set('Authorization', desk()).set('Idempotency-Key', idemKey());
    if (traceId) req.set('x-trace-id', traceId);
    const res = await req.send({ slotId, patientId: randomUUID() }).expect(201);
    return res.body.data as { appointmentId: string; patientId: string; scheduledAt: string };
  };
  const checkIn = async (appointmentId: string) => {
    const res = await http()
      .post('/api/v1/check-ins')
      .set('Authorization', desk())
      .set('Idempotency-Key', idemKey())
      .send({ appointmentId })
      .expect(201);
    return res.body.data.queueTicket as { queueTicketId: string; ticketCode: string; patientId: string };
  };
  const ticketPost = (id: string, action: string, auth: string, body: object = {}) =>
    http().post(`/api/v1/queue-tickets/${id}/${action}`).set('Authorization', auth).send(body);
  /** A slot today makes the doctor "active" at the branch (walk-in, dispatch, transfer). */
  const activate = (id: string) => insertSlot(ctx.db, { branchId, doctorId: id, startsAt: minutesFromNow(180 + minute++) });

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

  it('booking writes AppointmentCreated with the full envelope, headers and the request trace id', async () => {
    const slotId = await futureSlot();
    const slot = (await ctx.db.query(`SELECT starts_at, ends_at FROM slots WHERE slot_id = $1`, [slotId])).rows[0];
    const a = await book(slotId, 'trace-32-booking');

    const rows = await outboxFor(ctx.db, a.appointmentId);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row).toMatchObject({
      aggregate_type: 'APPOINTMENT',
      aggregate_version: '1',
      event_type: 'scheduling.appointment.created.v1',
      routing_key: 'scheduling.appointment.created.v1',
      publish_attempts: 0,
      published_at: null,
    });
    expect(row.event_id).toMatch(UUID);
    expect(row.payload).toEqual({
      eventId: row.event_id,
      eventType: 'scheduling.appointment.created.v1',
      eventVersion: 1,
      occurredAt: expect.any(String),
      producer: ctx.config.events.producer,
      correlationId: 'trace-32-booking',
      aggregateId: a.appointmentId,
      aggregateVersion: 1,
      data: {
        appointmentId: a.appointmentId,
        patientId: a.patientId,
        doctorId,
        specialtyId,
        branchId,
        startsAt: slot.starts_at.toISOString(),
        endsAt: slot.ends_at.toISOString(),
        timezone: ctx.config.timezone,
        bookingSource: 'RECEPTION',
        appointmentStatus: 'CONFIRMED',
      },
    });
    expect(Number.isNaN(Date.parse(row.payload.occurredAt as string))).toBe(false);
    expect(row.headers).toEqual({
      'x-event-id': row.event_id,
      'x-correlation-id': 'trace-32-booking',
      'content-type': 'application/json',
    });
  });

  it('without x-trace-id the generated trace id (response header) is the correlationId', async () => {
    const slotId = await futureSlot();
    const res = await http()
      .post('/api/v1/appointments')
      .set('Authorization', desk())
      .set('Idempotency-Key', idemKey())
      .send({ slotId, patientId: randomUUID() })
      .expect(201);
    const [row] = await outboxFor(ctx.db, res.body.data.appointmentId);
    expect(row.payload.correlationId).toBe(res.headers['x-trace-id']);
    expect(row.headers['x-correlation-id']).toBe(res.headers['x-trace-id']);
  });

  it.each([
    ['a valid x-correlation-id is kept, apart from x-trace-id', 'corr-7f3a.flow_1', 'corr-7f3a.flow_1'],
    ['an invalid x-correlation-id falls back to x-trace-id', 'bad id with spaces', 'trace-of-request'],
  ])('%s and echoed (#125, as Clinical/Consumer/Provider)', async (_name, sent, expected) => {
    const slotId = await futureSlot();
    const res = await http()
      .post('/api/v1/appointments')
      .set('Authorization', desk())
      .set('Idempotency-Key', idemKey())
      .set('x-trace-id', 'trace-of-request')
      .set('x-correlation-id', sent)
      .send({ slotId, patientId: randomUUID() })
      .expect(201);
    expect(res.headers['x-trace-id']).toBe('trace-of-request');
    expect(res.headers['x-correlation-id']).toBe(expected);
    const [row] = await outboxFor(ctx.db, res.body.data.appointmentId);
    expect(row.payload.correlationId).toBe(expected);
    expect(row.headers['x-correlation-id']).toBe(expected);
  });

  it('converting a HELD reservation also writes AppointmentCreated (bookingSource ONLINE)', async () => {
    const slotId = await futureSlot();
    const patientId = randomUUID();
    const self = bearer(ctx.config, { patientId, permissions: ['appointment.create.self'] });
    const held = await http()
      .post('/api/v1/slot-reservations')
      .set('Authorization', self)
      .set('Idempotency-Key', idemKey())
      .send({ slotId, patientId })
      .expect(201);
    const res = await http()
      .post(`/api/v1/slot-reservations/${held.body.data.reservationId}/convert`)
      .set('Authorization', self)
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(201);
    const appointmentId = res.body.data.appointmentId;
    const rows = await outboxFor(ctx.db, appointmentId);
    expect(rows.map((r) => r.routing_key)).toEqual(['scheduling.appointment.created.v1']);
    expect(rows[0].payload.data).toMatchObject({ patientId, bookingSource: 'ONLINE', appointmentStatus: 'CONFIRMED' });
  });

  it('reschedule then cancel append versions 2 and 3 without free text; a rejected request writes nothing', async () => {
    const first = await futureSlot();
    const second = await futureSlot();
    const slots = await ctx.db.query(`SELECT slot_id, starts_at, ends_at FROM slots WHERE slot_id = ANY($1::uuid[])`, [
      [first, second],
    ]);
    const at = (id: string) => slots.rows.find((s) => s.slot_id === id)!;
    const a = await book(first);

    await http()
      .post(`/api/v1/appointments/${a.appointmentId}/reschedule`)
      .set('Authorization', desk())
      .send({ newSlotId: second, reason: 'secret reschedule note' })
      .expect(200);
    await http()
      .post(`/api/v1/appointments/${a.appointmentId}/cancel`)
      .set('Authorization', desk())
      .send({ reason: 'secret cancel note' })
      .expect(200);
    await http().post(`/api/v1/appointments/${a.appointmentId}/cancel`).set('Authorization', desk()).send({}).expect(409);

    const rows = await outboxFor(ctx.db, a.appointmentId);
    expect(rows.map((r) => [r.routing_key, r.payload.aggregateVersion])).toEqual([
      ['scheduling.appointment.created.v1', 1],
      ['scheduling.appointment.rescheduled.v1', 2],
      ['scheduling.appointment.cancelled.v1', 3],
    ]);
    expect(rows[1].payload.data).toEqual({
      appointmentId: a.appointmentId,
      patientId: a.patientId,
      doctorId,
      branchId,
      oldStartsAt: at(first).starts_at.toISOString(),
      oldEndsAt: at(first).ends_at.toISOString(),
      newStartsAt: at(second).starts_at.toISOString(),
      newEndsAt: at(second).ends_at.toISOString(),
      changedByUserId: deskUser,
    });
    expect(rows[2].payload.data).toEqual({
      appointmentId: a.appointmentId,
      patientId: a.patientId,
      doctorId,
      branchId,
      startsAt: at(second).starts_at.toISOString(),
      cancelledAt: expect.any(String),
      cancelledByUserId: deskUser,
    });
    expect(JSON.stringify(rows)).not.toMatch(/secret/);
  });

  it('check-in and the doctor lifecycle write queue events in order; doctor status events only on real changes', async () => {
    const doc = randomUUID();
    const { appointmentId } = await insertAppointment(ctx.db, {
      branchId,
      doctorId: doc,
      patientId: randomUUID(),
      startsAt: minutesFromNow(30),
    });
    const t = await checkIn(appointmentId);
    await http().post('/api/v1/queue-tickets/call-next').set('Authorization', doctor(doc)).send({}).expect(200);
    await ticketPost(t.queueTicketId, 'call', doctor(doc)).expect(200); // recall
    await ticketPost(t.queueTicketId, 'start', doctor(doc)).expect(200);
    await ticketPost(t.queueTicketId, 'complete', doctor(doc)).expect(200);
    await ticketPost(t.queueTicketId, 'complete', doctor(doc)).expect(409);

    const rows = await outboxFor(ctx.db, t.queueTicketId);
    expect(rows.map((r) => [r.aggregate_type, r.routing_key, r.payload.aggregateVersion])).toEqual([
      ['QUEUE_TICKET', 'queue.patient.checked-in.v1', 1],
      ['QUEUE_TICKET', 'queue.ticket.called.v1', 2],
      ['QUEUE_TICKET', 'queue.ticket.called.v1', 3],
      ['QUEUE_TICKET', 'queue.ticket.started.v1', 4],
      ['QUEUE_TICKET', 'queue.ticket.completed.v1', 5],
    ]);
    const base = { queueTicketId: t.queueTicketId, patientId: t.patientId, doctorId: doc, branchId };
    expect(rows[0].payload.data).toEqual({
      ...base,
      checkedInAt: expect.any(String),
      source: 'APPOINTMENT',
      ticketNumber: t.ticketCode,
    });
    // Unknown optional values (no room here) are left out, not sent as null (#125).
    expect(rows[1].payload.data).toEqual({
      ...base,
      ticketNumber: t.ticketCode,
      calledAt: expect.any(String),
      callSequence: 1,
    });
    expect(rows[2].payload.data).toMatchObject({ callSequence: 2 });
    expect(rows[3].payload.data).toEqual({ ...base, startedAt: expect.any(String) });
    expect(rows[4].payload.data).toEqual({ ...base, completedAt: expect.any(String), completionCode: 'NORMAL' });

    // BUSY on call, nothing on recall/start (still BUSY), AVAILABLE on complete.
    const status = await outboxFor(ctx.db, doc);
    expect(status.map((r) => [r.aggregate_type, r.routing_key, r.payload.data.previousStatus, r.payload.data.status])).toEqual([
      ['DOCTOR_OPERATIONAL_STATUS', 'queue.doctor.operational-status.changed.v1', undefined, 'BUSY'],
      ['DOCTOR_OPERATIONAL_STATUS', 'queue.doctor.operational-status.changed.v1', 'BUSY', 'AVAILABLE'],
    ]);
    // `status` as in realtime-contract.md (#125); no room and no current ticket are left out.
    expect(status[1].payload.data).toEqual({
      doctorId: doc,
      branchId,
      status: 'AVAILABLE',
      previousStatus: 'BUSY',
      changedAt: expect.any(String),
    });

    // Setting the same state again is not a change; ON_BREAK is.
    const put = (state: string) =>
      http().put(`/api/v1/doctors/${doc}/operational-status`).set('Authorization', doctor(doc)).send({ state, note: 'secret' });
    await put('AVAILABLE').expect(200);
    await put('ON_BREAK').expect(200);
    const after = await outboxFor(ctx.db, doc);
    expect(after.map((r) => r.payload.data.status)).toEqual(['BUSY', 'AVAILABLE', 'ON_BREAK']);
    expect(JSON.stringify(after)).not.toMatch(/secret/);
  });

  it('walk-in, dispatch, transfer, reprioritize and mark-late emit reason codes, never the free-text reason', async () => {
    const docA = randomUUID();
    const docB = randomUUID();
    await activate(docA);
    await activate(docB);
    const walk = await http()
      .post('/api/v1/walk-ins')
      .set('Authorization', desk())
      .set('Idempotency-Key', idemKey())
      .send({ patientId: randomUUID(), branchId, requestedDoctorId: docA, specialtyId, reason: 'secret walk-in' })
      .expect(201);
    const w = walk.body.data.queueTicket;
    await ticketPost(w.queueTicketId, 'dispatch', desk(), { doctorId: docB }).expect(200);
    await ticketPost(w.queueTicketId, 'transfer', desk(), { toDoctorId: docA, reason: 'secret transfer' }).expect(200);
    await ticketPost(w.queueTicketId, 'reprioritize', desk(), { priorityScore: 500, reason: 'secret priority' }).expect(200);

    const rows = await outboxFor(ctx.db, w.queueTicketId);
    expect(rows.map((r) => r.routing_key)).toEqual([
      'queue.walk-in.registered.v1',
      'queue.ticket.dispatched.v1',
      'queue.ticket.dispatched.v1',
      'queue.ticket.reordered.v1',
    ]);
    expect(rows[0].payload.data).toEqual({
      queueTicketId: w.queueTicketId,
      patientId: w.patientId,
      doctorId: docA,
      specialtyId,
      branchId,
      ticketNumber: w.ticketCode,
      queueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      registeredAt: expect.any(String),
    });
    expect(rows[1].payload.data).toEqual({
      queueTicketId: w.queueTicketId,
      patientId: w.patientId,
      branchId,
      toDoctorId: docB,
      dispatchedAt: expect.any(String),
      actorUserId: deskUser,
      reasonCode: 'DISPATCH',
    });
    expect(rows[2].payload.data).toMatchObject({ toDoctorId: docA, reasonCode: 'TRANSFER' });
    expect(rows[3].payload.data).toEqual({
      queueTicketId: w.queueTicketId,
      patientId: w.patientId,
      doctorId: docA,
      branchId,
      previousPosition: 1,
      newPosition: 1,
      reasonCode: 'REPRIORITIZE',
      actorUserId: deskUser,
      changedAt: expect.any(String),
    });
    expect(JSON.stringify(rows)).not.toMatch(/secret/);

    // mark-late: the on-time ticket (300) waits behind the walk-in (now 500) and stays 2nd at the late score (200).
    const { appointmentId } = await insertAppointment(ctx.db, {
      branchId,
      doctorId: docA,
      patientId: randomUUID(),
      startsAt: minutesFromNow(5),
    });
    const t = await checkIn(appointmentId);
    await ticketPost(t.queueTicketId, 'mark-late', desk(), { reason: 'secret late' }).expect(200);
    const late = (await outboxFor(ctx.db, t.queueTicketId)).at(-1)!;
    expect(late.routing_key).toBe('queue.ticket.reordered.v1');
    expect(late.payload.data).toMatchObject({
      previousPosition: 2,
      newPosition: 2,
      reasonCode: 'LATE_ARRIVAL',
      actorUserId: deskUser,
    });
    expect(JSON.stringify(late)).not.toMatch(/secret/);
  });

  it('expiry: check-in past the grace period writes GRACE_PERIOD_EXCEEDED, a no-show writes NO_SHOW', async () => {
    const doc = randomUUID();
    const past = await insertAppointment(ctx.db, {
      branchId,
      doctorId: doc,
      patientId: randomUUID(),
      startsAt: minutesFromNow(-60),
    });
    await http()
      .post('/api/v1/check-ins')
      .set('Authorization', desk())
      .set('Idempotency-Key', idemKey())
      .send({ appointmentId: past.appointmentId })
      .expect(422);
    const expired = await outboxFor(ctx.db, past.appointmentId);
    expect(expired.map((r) => r.routing_key)).toEqual(['scheduling.appointment.expired.v1']);
    expect(expired[0].payload.data).toEqual({
      appointmentId: past.appointmentId,
      patientId: expect.stringMatching(UUID),
      expiredAt: expect.any(String),
      reasonCode: 'GRACE_PERIOD_EXCEEDED',
    });

    const soon = await insertAppointment(ctx.db, {
      branchId,
      doctorId: doc,
      patientId: randomUUID(),
      startsAt: minutesFromNow(20),
    });
    const t = await checkIn(soon.appointmentId);
    await ticketPost(t.queueTicketId, 'mark-no-show', desk(), { reason: 'secret no-show' }).expect(200);
    const appointmentRows = await outboxFor(ctx.db, soon.appointmentId);
    expect(appointmentRows.map((r) => [r.routing_key, r.payload.data.reasonCode])).toEqual([
      ['scheduling.appointment.expired.v1', 'NO_SHOW'],
    ]);
    expect(JSON.stringify(appointmentRows)).not.toMatch(/secret/);
  });
});
