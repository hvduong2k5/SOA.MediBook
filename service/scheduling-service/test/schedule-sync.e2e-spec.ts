/*
 * E2E tests for issue #32: provider.doctor.schedule.changed.v1 handling (slot generation, closing slots on cancel,
 * inbox dedupe, stale versions) and POST /api/v1/slots/sync-from-provider-schedule.
 * Run ONLY against an empty, disposable database.
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { ScheduleChangedEvent } from '../src/events/schedule-event';
import { ScheduleSyncService } from '../src/events/schedule-sync.service';
import { bearer, daysFromNow, idemKey, insertAppointment, insertSlot, startApp, TestContext, upsertBookingPolicy } from './helpers';

type ChangeType = ScheduleChangedEvent['data']['changeType'];

interface ScheduleFixture {
  scheduleId: string;
  doctorId: string;
  branchId: string;
  specialtyId: string;
  roomId: string;
  startsAt: string;
  endsAt: string;
}

const plus = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000).toISOString();

describe('Provider schedule sync (#32)', () => {
  let ctx: TestContext;
  let sync: ScheduleSyncService;
  const http = () => request(ctx.app.getHttpServer());

  let day = 4;
  /** A fresh schedule of 60 minutes on its own future day. */
  const schedule = (): ScheduleFixture => {
    const startsAt = daysFromNow(day++, 120);
    return {
      scheduleId: randomUUID(),
      doctorId: randomUUID(),
      branchId: randomUUID(),
      specialtyId: randomUUID(),
      roomId: randomUUID(),
      startsAt,
      endsAt: plus(startsAt, 60),
    };
  };
  const event = (
    s: ScheduleFixture,
    changeType: ChangeType,
    scheduleVersion: number,
    over: Partial<ScheduleChangedEvent['data']> = {},
  ): ScheduleChangedEvent => ({
    eventId: randomUUID(),
    eventType: 'provider.doctor.schedule.changed.v1',
    correlationId: `corr-${randomUUID()}`,
    aggregateVersion: scheduleVersion,
    data: {
      scheduleId: s.scheduleId,
      doctorId: s.doctorId,
      branchId: s.branchId,
      specialtyId: s.specialtyId,
      roomId: s.roomId,
      shiftId: null,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      changeType,
      scheduleVersion,
      ...over,
    },
  });
  const slotsOf = async (doctorId: string) =>
    (
      await ctx.db.query<{
        slot_id: string;
        starts_at: Date;
        slot_status: string;
        provider_schedule_id: string | null;
        capacity: number;
        booked_count: number;
        reserved_count: number;
        room_id: string | null;
        specialty_id: string | null;
      }>(
        `SELECT slot_id, starts_at, slot_status, provider_schedule_id, capacity, booked_count, reserved_count, room_id,
           specialty_id
         FROM slots WHERE doctor_id = $1 ORDER BY starts_at`,
        [doctorId],
      )
    ).rows;
  const statuses = async (doctorId: string) => (await slotsOf(doctorId)).map((r) => r.slot_status);

  beforeAll(async () => {
    ctx = await startApp();
    sync = ctx.app.get(ScheduleSyncService);
    await upsertBookingPolicy(ctx.db); // default slot 15 minutes, capacity 1
  });
  afterAll(() => ctx.app.close());

  it('PUBLISHED generates OPEN slots from the booking policy duration and capacity', async () => {
    const s = schedule();
    const result = await sync.handle(event(s, 'PUBLISHED', 1));
    expect(result).toMatchObject({ outcome: 'PROCESSED', generated: 4, cancelled: 0 });

    const slots = await slotsOf(s.doctorId);
    expect(slots.map((r) => r.starts_at.toISOString())).toEqual([0, 15, 30, 45].map((m) => plus(s.startsAt, m)));
    for (const r of slots) {
      expect(r).toMatchObject({
        slot_status: 'OPEN',
        provider_schedule_id: s.scheduleId,
        capacity: 1,
        room_id: s.roomId,
        specialty_id: s.specialtyId,
      });
    }
    const copy = await ctx.db.query(`SELECT status, schedule_version FROM provider_schedules WHERE schedule_id = $1`, [
      s.scheduleId,
    ]);
    expect(copy.rows[0]).toEqual({ status: 'PUBLISHED', schedule_version: '1' });
  });

  it('handles a redelivered event once and skips an older version as STALE', async () => {
    const s = schedule();
    const v2 = event(s, 'PUBLISHED', 2);
    expect((await sync.handle(v2)).outcome).toBe('PROCESSED');
    expect((await sync.handle(v2)).outcome).toBe('DUPLICATE');
    const old = event(s, 'CANCELLED', 1);
    expect((await sync.handle(old)).outcome).toBe('STALE');

    expect(await statuses(s.doctorId)).toEqual(['OPEN', 'OPEN', 'OPEN', 'OPEN']);
    const inbox = await ctx.db.query(
      `SELECT event_id, processing_status FROM inbox_messages WHERE event_id = ANY($1::uuid[]) ORDER BY processing_status`,
      [[v2.eventId, old.eventId]],
    );
    expect(inbox.rows).toEqual([
      { event_id: v2.eventId, processing_status: 'PROCESSED' },
      { event_id: old.eventId, processing_status: 'STALE' },
    ]);
  });

  it('UPDATED that narrows the window cancels the OPEN slots outside it and moves the room', async () => {
    const s = schedule();
    await sync.handle(event(s, 'PUBLISHED', 1));
    const newRoom = randomUUID();
    const result = await sync.handle(
      event(s, 'UPDATED', 2, { startsAt: plus(s.startsAt, 15), endsAt: plus(s.startsAt, 45), roomId: newRoom }),
    );
    expect(result).toMatchObject({ outcome: 'PROCESSED', generated: 0, cancelled: 2 });
    const slots = await slotsOf(s.doctorId);
    expect(slots.map((r) => r.slot_status)).toEqual(['CANCELLED', 'OPEN', 'OPEN', 'CANCELLED']);
    expect(slots.filter((r) => r.slot_status === 'OPEN').map((r) => r.room_id)).toEqual([newRoom, newRoom]);
  });

  it('CANCELLED closes future OPEN slots, releases holds and lists CONFIRMED appointments without cancelling them', async () => {
    const s = schedule();
    await sync.handle(event(s, 'PUBLISHED', 1));
    const [first, second] = await slotsOf(s.doctorId);
    const patientId = randomUUID();
    const self = bearer(ctx.config, { patientId, permissions: ['appointment.create.self', 'appointment.read.self'] });
    const held = await http()
      .post('/api/v1/slot-reservations')
      .set('Authorization', self)
      .set('Idempotency-Key', idemKey())
      .send({ slotId: first.slot_id, patientId })
      .expect(201);
    const booked = await http()
      .post('/api/v1/appointments')
      .set('Authorization', self)
      .set('Idempotency-Key', idemKey())
      .send({ slotId: second.slot_id, patientId })
      .expect(201);
    const appointmentId = booked.body.data.appointmentId;
    const otherDoctorBooking = await insertAppointment(ctx.db, {
      branchId: s.branchId,
      doctorId: randomUUID(),
      startsAt: plus(s.startsAt, 45),
      patientId: randomUUID(),
    });
    // A slot of this schedule that already started is history: left alone.
    const pastSlot = await insertSlot(ctx.db, { branchId: s.branchId, doctorId: s.doctorId, startsAt: daysFromNow(-1, 120) });
    await ctx.db.query(`UPDATE slots SET provider_schedule_id = $2 WHERE slot_id = $1`, [pastSlot, s.scheduleId]);

    const result = await sync.handle(event(s, 'CANCELLED', 2));
    expect(result).toMatchObject({
      outcome: 'PROCESSED',
      generated: 0,
      cancelled: 4,
      releasedReservations: 1,
      affectedAppointments: 1,
    });

    const slots = await slotsOf(s.doctorId);
    expect(slots.map((r) => [r.slot_status, r.booked_count, r.reserved_count])).toEqual([
      ['OPEN', 0, 0], // the past slot
      ['CANCELLED', 0, 0],
      ['CANCELLED', 1, 0],
      ['CANCELLED', 0, 0],
      ['CANCELLED', 0, 0],
    ]);
    const reservation = await ctx.db.query(
      `SELECT reservation_status, cancellation_reason FROM reservations WHERE reservation_id = $1`,
      [held.body.data.reservationId],
    );
    expect(reservation.rows[0]).toEqual({ reservation_status: 'RELEASED', cancellation_reason: 'SCHEDULE_CANCELLED' });
    const appointment = await ctx.db.query(`SELECT status FROM appointments WHERE appointment_id = $1`, [appointmentId]);
    expect(appointment.rows[0].status).toBe('CONFIRMED');
    const otherDoctorSlot = await ctx.db.query(`SELECT slot_status FROM slots WHERE slot_id = $1`, [otherDoctorBooking.slotId]);
    expect(otherDoctorSlot.rows[0].slot_status).toBe('OPEN');
    const otherDoctorAffected = await ctx.db.query(
      `SELECT count(*)::int AS n FROM schedule_affected_appointments WHERE appointment_id = $1 AND schedule_id = $2`,
      [otherDoctorBooking.appointmentId, s.scheduleId],
    );
    expect(otherDoctorAffected.rows[0].n).toBe(0);
    const affected = await ctx.db.query(
      `SELECT appointment_id, schedule_id, branch_id, doctor_id, change_type, resolved_at FROM schedule_affected_appointments
       WHERE schedule_id = $1`,
      [s.scheduleId],
    );
    expect(affected.rows).toEqual([
      {
        appointment_id: appointmentId,
        schedule_id: s.scheduleId,
        branch_id: s.branchId,
        doctor_id: s.doctorId,
        change_type: 'CANCELLED',
        resolved_at: null,
      },
    ]);
    const audit = await ctx.db.query(
      `SELECT actor_user_id, branch_id, detail FROM scheduling_audit_logs WHERE resource_id = $1`,
      [s.scheduleId],
    );
    expect(audit.rows).toEqual([
      {
        actor_user_id: null,
        branch_id: s.branchId,
        detail: expect.objectContaining({ changeType: 'CANCELLED', cancelled: 4, affectedAppointments: 1 }),
      },
    ]);

    // A later cancel of the same schedule finds nothing more to close.
    const again = await sync.handle(event(s, 'LEAVE_APPROVED', 3));
    expect(again).toMatchObject({ outcome: 'PROCESSED', cancelled: 0, affectedAppointments: 0 });
    expect(
      (await ctx.db.query(`SELECT count(*)::int AS n FROM schedule_affected_appointments WHERE schedule_id = $1`, [s.scheduleId]))
        .rows[0].n,
    ).toBe(1);
  });

  it('reopens a resolved affected row when a later change closes the slot the appointment was moved to (#120)', async () => {
    const s = schedule();
    await sync.handle(event(s, 'PUBLISHED', 1));
    const [first, second] = await slotsOf(s.doctorId);
    const patientId = randomUUID();
    const booked = await http()
      .post('/api/v1/appointments')
      .set('Authorization', bearer(ctx.config, { patientId, permissions: ['appointment.create.self'] }))
      .set('Idempotency-Key', idemKey())
      .send({ slotId: first.slot_id, patientId })
      .expect(201);
    const appointmentId = booked.body.data.appointmentId;
    const desk = bearer(ctx.config, { branchIds: [s.branchId], permissions: ['appointment.read.all', 'appointment.manage'] });
    const openRows = async () =>
      (await http().get('/api/v1/affected-appointments').set('Authorization', desk).query({ resolved: 'false' }).expect(200))
        .body.data;

    // Narrowed window closes the first slot: the appointment is listed for the desk.
    await sync.handle(event(s, 'UPDATED', 2, { startsAt: plus(s.startsAt, 15) }));
    expect(await openRows()).toEqual([expect.objectContaining({ appointmentId, scheduleId: s.scheduleId, changeType: 'UPDATED' })]);

    // The desk moves it to a slot still inside the schedule: resolved.
    await http()
      .post(`/api/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', desk)
      .send({ newSlotId: second.slot_id })
      .expect(200);
    expect(await openRows()).toEqual([]);

    // The whole schedule is cancelled later: the new slot closes and the same row is listed again.
    const result = await sync.handle(event(s, 'CANCELLED', 3, { startsAt: plus(s.startsAt, 15) }));
    expect(result).toMatchObject({ outcome: 'PROCESSED', affectedAppointments: 1 });
    expect(await openRows()).toEqual([
      expect.objectContaining({ appointmentId, changeType: 'CANCELLED', resolvedAt: null, scheduledAt: second.starts_at.toISOString() }),
    ]);
    const rows = await ctx.db.query(`SELECT count(*)::int AS n FROM schedule_affected_appointments WHERE appointment_id = $1`, [
      appointmentId,
    ]);
    expect(rows.rows[0].n).toBe(1);
  });

  it('LEAVE_APPROVED cancels the schedule; the replacement schedule reopens the remaining slots', async () => {
    const s = schedule();
    await sync.handle(event(s, 'PUBLISHED', 1));
    await sync.handle(event(s, 'LEAVE_APPROVED', 2));
    expect(await statuses(s.doctorId)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED']);

    const replacement = { ...s, scheduleId: randomUUID(), endsAt: plus(s.startsAt, 30) };
    const result = await sync.handle(event(replacement, 'PUBLISHED', 1, { replacesScheduleId: s.scheduleId }));
    expect(result).toMatchObject({ outcome: 'PROCESSED', generated: 2 });
    const slots = await slotsOf(s.doctorId);
    expect(slots.map((r) => [r.slot_status, r.provider_schedule_id])).toEqual([
      ['OPEN', replacement.scheduleId],
      ['OPEN', replacement.scheduleId],
      ['CANCELLED', s.scheduleId],
      ['CANCELLED', s.scheduleId],
    ]);
  });

  it('keeps the replacement slots when its event is handled before the leave cancellation', async () => {
    const s = schedule();
    await sync.handle(event(s, 'PUBLISHED', 1));
    // Outbox rows of one decision share created_at and are ordered by random event id, so the replacement can
    // arrive first; the leave cancellation must not close the slots the replacement covers.
    const replacement = { ...s, scheduleId: randomUUID(), endsAt: plus(s.startsAt, 30) };
    await sync.handle(event(replacement, 'PUBLISHED', 1, { replacesScheduleId: s.scheduleId }));
    const result = await sync.handle(event(s, 'LEAVE_APPROVED', 2));
    expect(result).toMatchObject({ outcome: 'PROCESSED', generated: 0, cancelled: 2 });

    const slots = await slotsOf(s.doctorId);
    expect(slots.map((r) => [r.slot_status, r.provider_schedule_id])).toEqual([
      ['OPEN', replacement.scheduleId],
      ['OPEN', replacement.scheduleId],
      ['CANCELLED', s.scheduleId],
      ['CANCELLED', s.scheduleId],
    ]);
  });

  it('adopts orphan slots inside a published window and closes them, with their appointments, on leave approval', async () => {
    const s = schedule();
    const patientId = randomUUID();
    // Slots seeded directly (no provider_schedule_id) on the schedule grid, one with a CONFIRMED appointment.
    const booked = await insertAppointment(ctx.db, {
      branchId: s.branchId,
      doctorId: s.doctorId,
      startsAt: plus(s.startsAt, 15),
      patientId,
    });
    const before = await insertSlot(ctx.db, { branchId: s.branchId, doctorId: s.doctorId, startsAt: plus(s.startsAt, -15) });
    const after = await insertSlot(ctx.db, { branchId: s.branchId, doctorId: s.doctorId, startsAt: plus(s.startsAt, 75) });
    // Starts before the window but overlaps it: closed by the leave, like an in-window orphan.
    const straddling = await insertSlot(ctx.db, { branchId: s.branchId, doctorId: s.doctorId, startsAt: plus(s.startsAt, -5) });

    // Three slots are generated; the orphan at +15 keeps its row (unique doctor, start) and is adopted.
    expect(await sync.handle(event(s, 'PUBLISHED', 1))).toMatchObject({ outcome: 'PROCESSED', generated: 3 });
    const slots = await slotsOf(s.doctorId);
    expect(slots.map((r) => r.starts_at.toISOString())).toEqual(
      [-15, -5, 0, 15, 30, 45, 75].map((m) => plus(s.startsAt, m)),
    );
    expect(slots.find((r) => r.starts_at.toISOString() === plus(s.startsAt, 15))).toMatchObject({
      slot_id: booked.slotId,
      slot_status: 'OPEN',
      provider_schedule_id: s.scheduleId,
      booked_count: 1,
    });

    const leave = await sync.handle(event(s, 'LEAVE_APPROVED', 2));
    expect(leave).toMatchObject({ outcome: 'PROCESSED', cancelled: 5, affectedAppointments: 1 });
    const byId = new Map((await slotsOf(s.doctorId)).map((r) => [r.slot_id, r]));
    expect(byId.get(booked.slotId)).toMatchObject({ slot_status: 'CANCELLED', provider_schedule_id: s.scheduleId });
    expect(byId.get(straddling)).toMatchObject({ slot_status: 'CANCELLED', provider_schedule_id: s.scheduleId });
    // Orphans outside the leave window are untouched.
    expect(byId.get(before)).toMatchObject({ slot_status: 'OPEN', provider_schedule_id: null });
    expect(byId.get(after)).toMatchObject({ slot_status: 'OPEN', provider_schedule_id: null });

    const affected = await ctx.db.query(
      `SELECT appointment_id, schedule_id, change_type FROM schedule_affected_appointments WHERE schedule_id = $1`,
      [s.scheduleId],
    );
    expect(affected.rows).toEqual([{ appointment_id: booked.appointmentId, schedule_id: s.scheduleId, change_type: 'LEAVE_APPROVED' }]);
    // The appointment itself is not cancelled by the leave: the desk resolves it.
    const appointment = await ctx.db.query(`SELECT status FROM appointments WHERE appointment_id = $1`, [booked.appointmentId]);
    expect(appointment.rows[0].status).toBe('CONFIRMED');
  });

  it('keeps an orphan slot open when a replacement PUBLISHED schedule covers it', async () => {
    const s = schedule();
    const replacement = { ...s, scheduleId: randomUUID(), endsAt: plus(s.startsAt, 30) };
    await sync.handle(event(replacement, 'PUBLISHED', 1, { replacesScheduleId: s.scheduleId }));
    // Seeded after the replacement was stored (demo seed re-run): still unclaimed but the doctor works that window.
    const covered = await insertSlot(ctx.db, { branchId: s.branchId, doctorId: s.doctorId, startsAt: plus(s.startsAt, 5) });
    const uncovered = await insertSlot(ctx.db, { branchId: s.branchId, doctorId: s.doctorId, startsAt: plus(s.startsAt, 35) });

    expect(await sync.handle(event(s, 'LEAVE_APPROVED', 2))).toMatchObject({ outcome: 'PROCESSED', cancelled: 1 });

    const byId = new Map((await slotsOf(s.doctorId)).map((r) => [r.slot_id, r]));
    expect(byId.get(covered)).toMatchObject({ slot_status: 'OPEN', provider_schedule_id: null });
    expect(byId.get(uncovered)).toMatchObject({ slot_status: 'CANCELLED', provider_schedule_id: s.scheduleId });
  });

  describe('POST /api/v1/slots/sync-from-provider-schedule', () => {
    const path = '/api/v1/slots/sync-from-provider-schedule';
    const manager = () => bearer(ctx.config, { roles: ['ADMIN'], permissions: ['slot.manage'] });
    const localDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: ctx.config.timezone }).format(new Date(iso));

    it('regenerates missing slots of PUBLISHED schedules in the date range, honouring filters', async () => {
      const s = schedule();
      await sync.handle(event(s, 'PUBLISHED', 1));
      await ctx.db.query(`DELETE FROM slots WHERE provider_schedule_id = $1`, [s.scheduleId]); // drift
      const date = localDate(s.startsAt);

      await http()
        .post(path)
        .set('Authorization', manager())
        .send({ fromDate: date, toDate: date, doctorId: randomUUID() })
        .expect(202);
      expect(await slotsOf(s.doctorId)).toHaveLength(0);

      const res = await http()
        .post(path)
        .set('Authorization', manager())
        .send({ fromDate: date, toDate: date, branchId: s.branchId, doctorScheduleId: s.scheduleId })
        .expect(202);
      expect(res.body).toEqual({
        data: {
          syncRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          fromDate: date,
          toDate: date,
          acceptedAt: expect.any(String),
        },
        requestId: expect.any(String),
      });
      expect(await statuses(s.doctorId)).toEqual(['OPEN', 'OPEN', 'OPEN', 'OPEN']);
      const audit = await ctx.db.query(
        `SELECT resource_id, detail FROM scheduling_audit_logs WHERE action = 'SLOTS_SYNCED_FROM_PROVIDER_SCHEDULE' AND resource_id = $1`,
        [res.body.data.syncRequestId],
      );
      expect(audit.rows[0].detail).toMatchObject({ schedules: 1, generated: 4, cancelled: 0 });
    });

    it('rejects anonymous (401), callers without slot.manage (403) and an inverted range (422)', async () => {
      await http().post(path).send({ fromDate: '2026-12-01', toDate: '2026-12-01' }).expect(401);
      await http()
        .post(path)
        .set('Authorization', bearer(ctx.config, { permissions: ['slot.read'] }))
        .send({ fromDate: '2026-12-01', toDate: '2026-12-01' })
        .expect(403);
      const inverted = await http()
        .post(path)
        .set('Authorization', manager())
        .send({ fromDate: '2026-12-02', toDate: '2026-12-01' })
        .expect(422);
      expect(inverted.body.errors.map((e: { field: string }) => e.field)).toEqual(['toDate']);
      const bad = await http().post(path).set('Authorization', manager()).send({ fromDate: '01/12/2026' }).expect(422);
      expect(bad.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['fromDate', 'toDate']);
    });
  });
});
