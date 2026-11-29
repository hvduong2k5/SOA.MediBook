/*
 * E2E journey for issue #33: the MUST flow of the demo through the REST API, one scenario after another on the same
 * branch and doctor (book online → check in → call/start/complete; late patient → no-show + walk-in; doctor cancels a
 * schedule → open slots closed, confirmed appointments listed for follow-up; patient cancels).
 * Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { randomUUID } from "crypto";
import * as request from "supertest";
import { ScheduleChangedEvent } from "../src/events/schedule-event";
import { ScheduleSyncService } from "../src/events/schedule-sync.service";
import {
  bearer,
  daysFromNow,
  idemKey,
  insertAppointment,
  insertSlot,
  minutesFromNow,
  noonTimezone,
  outboxFor,
  slotCounts,
  startApp,
  TestContext,
  upsertBookingPolicy,
  upsertQueuePolicy,
} from "./helpers";

const utcDate = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe("Scheduling journey (#33)", () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const branchId = randomUUID();
  const doctorId = randomUUID();
  const patientId = randomUUID();
  const patientUser = randomUUID();

  const patient = () =>
    bearer(ctx.config, {
      sub: patientUser,
      patientId,
      permissions: [
        "appointment.create.self",
        "appointment.read.self",
        "appointment.update.self",
        "appointment.cancel.self",
        "queue.read.self",
      ],
    });
  const desk = () =>
    bearer(ctx.config, {
      branchIds: [branchId],
      permissions: [
        "queue.checkin",
        "queue.walkin.create",
        "queue.read.all",
        "appointment.read.all",
      ],
    });
  const doctor = () =>
    bearer(ctx.config, {
      doctorId,
      permissions: [
        "queue.call",
        "queue.start",
        "queue.complete",
        "queue.read.assigned",
        "appointment.read.assigned",
      ],
    });
  const postKeyed = (path: string, auth: string, body: object = {}) =>
    http()
      .post(path)
      .set("Authorization", auth)
      .set("Idempotency-Key", idemKey())
      .send(body);
  const post = (path: string, auth: string, body: object = {}) =>
    http().post(path).set("Authorization", auth).send(body);
  const historyOf = async (appointmentId: string) =>
    (
      await ctx.db.query<{ action_code: string }>(
        `SELECT action_code FROM appointment_status_history WHERE appointment_id = $1 ORDER BY occurred_at, history_id`,
        [appointmentId],
      )
    ).rows.map((r) => r.action_code);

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

  let slotId: string;
  let appointmentId: string;
  let ticketId: string;

  it("1. patient sees a free slot, holds it, converts it: appointment CONFIRMED, visible in list and detail (F032–F036)", async () => {
    slotId = await insertSlot(ctx.db, {
      branchId,
      doctorId,
      startsAt: minutesFromNow(30),
    });

    // F032: availability is public (Guest).
    const avail = await http()
      .get("/api/v1/slots/availability")
      .query({ doctorId, fromDate: utcDate(-1), toDate: utcDate(1) })
      .expect(200);
    const offered = avail.body.data.flatMap(
      (d: { slots: { slotId: string; remainingCapacity: number }[] }) =>
        d.slots,
    );
    expect(offered).toEqual([
      expect.objectContaining({ slotId, remainingCapacity: 1 }),
    ]);

    const held = await postKeyed("/api/v1/slot-reservations", patient(), {
      slotId,
      patientId,
    }).expect(201);
    expect(held.body.data.status).toBe("HELD");
    expect(await slotCounts(ctx.db, slotId)).toMatchObject({
      reserved_count: 1,
      booked_count: 0,
    });
    const gone = await http()
      .get("/api/v1/slots/availability")
      .query({ doctorId, fromDate: utcDate(-1), toDate: utcDate(1) })
      .expect(200);
    expect(gone.body.data).toEqual([]);

    const converted = await postKeyed(
      `/api/v1/slot-reservations/${held.body.data.reservationId}/convert`,
      patient(),
    ).expect(201);
    expect(converted.body.data).toMatchObject({
      slotId,
      patientId,
      doctorId,
      branchId,
      status: "CONFIRMED",
      source: "ONLINE",
    });
    appointmentId = converted.body.data.appointmentId;
    expect(await slotCounts(ctx.db, slotId)).toMatchObject({
      reserved_count: 0,
      booked_count: 1,
    });

    // F035/F036: the patient, the doctor and the desk see it; another patient does not.
    for (const auth of [patient(), doctor(), desk()]) {
      const list = await http()
        .get("/api/v1/appointments")
        .set("Authorization", auth)
        .expect(200);
      expect(
        list.body.data.map((a: { appointmentId: string }) => a.appointmentId),
      ).toContain(appointmentId);
      const one = await http()
        .get(`/api/v1/appointments/${appointmentId}`)
        .set("Authorization", auth)
        .expect(200);
      expect(one.body.data).toMatchObject({
        appointmentId,
        status: "CONFIRMED",
      });
    }
    const stranger = bearer(ctx.config, {
      patientId: randomUUID(),
      permissions: ["appointment.read.self"],
    });
    await http()
      .get(`/api/v1/appointments/${appointmentId}`)
      .set("Authorization", stranger)
      .expect(404);
  });

  it("2. the desk checks the patient in on time: ticket priority 300 at the head of the queue (F044, F046)", async () => {
    const res = await postKeyed("/api/v1/check-ins", desk(), {
      appointmentId,
    }).expect(201);
    expect(res.body.data).toMatchObject({
      appointmentId,
      patientId,
      arrivalType: "ON_TIME",
    });
    expect(res.body.data.queueTicket).toMatchObject({
      doctorId,
      branchId,
      status: "WAITING",
      priorityScore: 300,
      ticketNumber: 1,
      position: 1,
      estimatedWaitMinutes: 0,
    });
    ticketId = res.body.data.queueTicket.queueTicketId;

    // F049/F050/F052: the patient sees their own ticket with the same position.
    const mine = await http()
      .get("/api/v1/queue-tickets/me")
      .set("Authorization", patient())
      .expect(200);
    expect(mine.body.data).toEqual([
      expect.objectContaining({ queueTicketId: ticketId, position: 1 }),
    ]);
  });

  it("3. the doctor calls next, recalls, starts and completes; appointment COMPLETED, doctor AVAILABLE (F051, F053–F055)", async () => {
    const called = await post(
      "/api/v1/queue-tickets/call-next",
      doctor(),
    ).expect(200);
    expect(called.body.data).toMatchObject({
      queueTicketId: ticketId,
      status: "CALLED",
    });
    await post(`/api/v1/queue-tickets/${ticketId}/call`, doctor()).expect(200);
    const busy = await http()
      .get(`/api/v1/doctors/${doctorId}/operational-status`)
      .set("Authorization", desk())
      .expect(200);
    expect(busy.body.data).toMatchObject({
      state: "BUSY",
      currentQueueTicketId: ticketId,
    });

    expect(
      (
        await post(`/api/v1/queue-tickets/${ticketId}/start`, doctor()).expect(
          200,
        )
      ).body.data.status,
    ).toBe("IN_PROGRESS");
    expect(
      (
        await post(
          `/api/v1/queue-tickets/${ticketId}/complete`,
          doctor(),
        ).expect(200)
      ).body.data.status,
    ).toBe("COMPLETED");

    const a = await http()
      .get(`/api/v1/appointments/${appointmentId}`)
      .set("Authorization", patient())
      .expect(200);
    expect(a.body.data).toMatchObject({
      status: "COMPLETED",
      queueTicketId: ticketId,
    });
    expect(a.body.data.completedAt).not.toBeNull();
    expect(await historyOf(appointmentId)).toEqual([
      "CREATED",
      "CHECKED_IN",
      "COMPLETED",
    ]);
    const free = await http()
      .get(`/api/v1/doctors/${doctorId}/operational-status`)
      .set("Authorization", desk())
      .expect(200);
    expect(free.body.data).toMatchObject({
      state: "AVAILABLE",
      currentQueueTicketId: null,
    });

    // The whole visit is in the outbox, in order, per aggregate.
    const keys = async (id: string) =>
      (await outboxFor(ctx.db, id)).map((r) => [
        r.routing_key,
        r.payload.aggregateVersion,
      ]);
    expect(await keys(appointmentId)).toEqual([
      ["scheduling.appointment.created.v1", 1],
    ]);
    expect(await keys(ticketId)).toEqual([
      ["queue.patient.checked-in.v1", 1],
      ["queue.ticket.called.v1", 2],
      ["queue.ticket.called.v1", 3],
      ["queue.ticket.started.v1", 4],
      ["queue.ticket.completed.v1", 5],
    ]);
    expect(
      (await outboxFor(ctx.db, doctorId)).map((r) => r.payload.data.state),
    ).toEqual(["BUSY", "AVAILABLE"]);
  });

  it("4. a patient 20 minutes late: 422, appointment EXPIRED with NO_SHOW; a walk-in gets priority 100 (F045, F047, F048, F057)", async () => {
    const latePatient = randomUUID();
    const late = await insertAppointment(ctx.db, {
      branchId,
      doctorId,
      patientId: latePatient,
      startsAt: minutesFromNow(-20),
    });

    const res = await postKeyed("/api/v1/check-ins", desk(), {
      appointmentId: late.appointmentId,
    }).expect(422);
    expect(res.body.code).toBe("GRACE_PERIOD_EXCEEDED");
    const a = await http()
      .get(`/api/v1/appointments/${late.appointmentId}`)
      .set("Authorization", desk())
      .expect(200);
    expect(a.body.data).toMatchObject({
      status: "EXPIRED",
      queueTicketId: null,
    });
    expect(await historyOf(late.appointmentId)).toEqual(["NO_SHOW"]);
    expect(
      (await outboxFor(ctx.db, late.appointmentId)).map((r) => [
        r.routing_key,
        r.payload.data.reasonCode,
      ]),
    ).toEqual([["scheduling.appointment.expired.v1", "GRACE_PERIOD_EXCEEDED"]]);

    const walk = await postKeyed("/api/v1/walk-ins", desk(), {
      patientId: latePatient,
      branchId,
      requestedDoctorId: doctorId,
      reason: "Đến trễ",
    }).expect(201);
    expect(walk.body.data.queueTicket).toMatchObject({
      source: "WALK_IN",
      appointmentId: null,
      priorityScore: 100,
      doctorId,
      ticketNumber: 2,
      position: 1,
    });
  });

  it("5. the doctor cancels a schedule: open slots closed, the confirmed appointment kept and listed for follow-up", async () => {
    const sync = ctx.app.get(ScheduleSyncService);
    const startsAt = daysFromNow(3, 120);
    const data: ScheduleChangedEvent["data"] = {
      scheduleId: randomUUID(),
      doctorId,
      branchId,
      specialtyId: randomUUID(),
      roomId: randomUUID(),
      shiftId: null,
      startsAt,
      endsAt: new Date(Date.parse(startsAt) + 60 * 60_000).toISOString(),
      changeType: "PUBLISHED",
      scheduleVersion: 1,
    };
    const send = (
      changeType: ScheduleChangedEvent["data"]["changeType"],
      scheduleVersion: number,
    ) =>
      sync.handle({
        eventId: randomUUID(),
        eventType: "provider.doctor.schedule.changed.v1",
        correlationId: randomUUID(),
        aggregateVersion: scheduleVersion,
        data: { ...data, changeType, scheduleVersion },
      });

    expect(await send("PUBLISHED", 1)).toMatchObject({
      outcome: "PROCESSED",
      generated: 4,
    });
    const fromDate = startsAt.slice(0, 10);
    const avail = await http()
      .get("/api/v1/slots/availability")
      .query({ doctorId, fromDate, toDate: utcDate(5) })
      .expect(200);
    const generated = avail.body.data.flatMap(
      (d: { slots: { slotId: string }[] }) => d.slots.map((s) => s.slotId),
    );
    expect(generated).toHaveLength(4);

    const booked = await postKeyed("/api/v1/appointments", patient(), {
      slotId: generated[1],
      patientId,
    }).expect(201);
    const bookedId = booked.body.data.appointmentId;
    const held = await postKeyed("/api/v1/slot-reservations", patient(), {
      slotId: generated[2],
      patientId,
    }).expect(201);

    expect(await send("CANCELLED", 2)).toMatchObject({
      outcome: "PROCESSED",
      cancelled: 4, // every OPEN slot of the schedule, the booked one included
      releasedReservations: 1,
      affectedAppointments: 1,
    });
    const after = await http()
      .get("/api/v1/slots/availability")
      .query({ doctorId, fromDate, toDate: utcDate(5) })
      .expect(200);
    expect(after.body.data).toEqual([]);
    const a = await http()
      .get(`/api/v1/appointments/${bookedId}`)
      .set("Authorization", patient())
      .expect(200);
    expect(a.body.data.status).toBe("CONFIRMED");
    const r = await ctx.db.query(
      `SELECT reservation_status FROM reservations WHERE reservation_id = $1`,
      [held.body.data.reservationId],
    );
    expect(r.rows[0].reservation_status).toBe("RELEASED");
    const affected = await ctx.db.query(
      `SELECT appointment_id, schedule_id, branch_id, resolved_at FROM schedule_affected_appointments WHERE schedule_id = $1`,
      [data.scheduleId],
    );
    expect(affected.rows).toEqual([
      {
        appointment_id: bookedId,
        schedule_id: data.scheduleId,
        branch_id: branchId,
        resolved_at: null,
      },
    ]);
  });

  it("the patient cancels a booking: CANCELLED, seat returned, cancellation event written (F038)", async () => {
    const otherSlot = await insertSlot(ctx.db, {
      branchId,
      doctorId,
      startsAt: daysFromNow(4, 60),
    });
    const booked = await postKeyed("/api/v1/appointments", patient(), {
      slotId: otherSlot,
      patientId,
    }).expect(201);
    const id = booked.body.data.appointmentId;
    const res = await post(`/api/v1/appointments/${id}/cancel`, patient(), {
      reason: "Bận việc",
    }).expect(200);
    expect(res.body.data).toMatchObject({ status: "CANCELLED" });
    expect(await slotCounts(ctx.db, otherSlot)).toMatchObject({
      booked_count: 0,
      slot_status: "OPEN",
    });
    expect((await outboxFor(ctx.db, id)).map((r) => r.routing_key)).toEqual([
      "scheduling.appointment.created.v1",
      "scheduling.appointment.cancelled.v1",
    ]);
  });
});
