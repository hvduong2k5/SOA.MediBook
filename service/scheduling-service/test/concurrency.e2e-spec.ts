/*
 * Contention, idempotency and queue-policy tests for issue #33: many concurrent requests on one seat, concurrent
 * check-ins sharing the ticket counter, Idempotency-Key replay for the four transactional POSTs, the grace-period
 * boundary and the queue snapshot against call-next.
 * Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { randomUUID } from "crypto";
import * as request from "supertest";
import {
  bearer,
  daysFromNow,
  idemKey,
  insertAppointment,
  insertSlot,
  minutesFromNow,
  noonTimezone,
  slotCounts,
  startApp,
  TestContext,
  upsertBookingPolicy,
  upsertQueuePolicy,
} from "./helpers";

interface Ticket {
  queueTicketId: string;
  ticketNumber: number;
  priorityScore: number;
  checkedInAt: string;
  position: number | null;
  estimatedWaitMinutes: number | null;
}

const AVERAGE_MINUTES = 10;

describe("Concurrency, idempotency and queue policy (#33)", () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  /** A new principal per call: the rate limit and idempotency keys are per user. */
  const receptionist = (branchId: string, sub: string = randomUUID()) =>
    bearer(ctx.config, {
      sub,
      branchIds: [branchId],
      permissions: [
        "appointment.create.on_behalf",
        "appointment.read.all",
        "queue.checkin",
        "queue.walkin.create",
        "queue.read.all",
      ],
    });
  const doctor = (doctorId: string) =>
    bearer(ctx.config, {
      doctorId,
      permissions: ["queue.call", "queue.read.assigned"],
    });
  const postKeyed = (
    path: string,
    auth: string,
    body: object,
    key: string = idemKey(),
  ) =>
    http()
      .post(path)
      .set("Authorization", auth)
      .set("Idempotency-Key", key)
      .send(body);
  const statuses = (rs: request.Response[]) => rs.map((r) => r.status).sort();

  beforeAll(async () => {
    process.env.TIMEZONE = noonTimezone();
    ctx = await startApp();
    await upsertBookingPolicy(ctx.db);
    await upsertQueuePolicy(ctx.db, {
      graceMinutes: 15,
      averageMinutes: AVERAGE_MINUTES,
    });
    // Open the pool's connections first: on a cold pool the first requests queue on connecting and never overlap.
    await Promise.all(
      Array.from({ length: 10 }, () => ctx.db.query("SELECT pg_sleep(0.05)")),
    );
  });
  afterAll(async () => {
    delete process.env.TIMEZONE;
    await ctx.app.close();
  });

  describe("one seat, 20 concurrent requests", () => {
    it("reservations: exactly one HELD, 19 × 409, reserved_count 1", async () => {
      const branchId = randomUUID();
      const slotId = await insertSlot(ctx.db, {
        branchId,
        startsAt: daysFromNow(2, 15),
        capacity: 1,
      });
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          postKeyed("/api/v1/slot-reservations", receptionist(branchId), {
            slotId,
            patientId: randomUUID(),
          }),
        ),
      );
      expect(statuses(results)).toEqual([201, ...Array(19).fill(409)]);
      expect(
        new Set(
          results.filter((r) => r.status === 409).map((r) => r.body.code),
        ),
      ).toEqual(new Set(["SLOT_ALREADY_BOOKED"]));
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({
        reserved_count: 1,
        booked_count: 0,
      });
      const held = await ctx.db.query(
        `SELECT count(*)::int AS n FROM reservations WHERE slot_id = $1 AND reservation_status = 'HELD'`,
        [slotId],
      );
      expect(held.rows[0].n).toBe(1);
    });

    it("appointments: exactly one CONFIRMED, 19 × 409, booked_count 1 (no lost update)", async () => {
      const branchId = randomUUID();
      const slotId = await insertSlot(ctx.db, {
        branchId,
        startsAt: daysFromNow(2, 30),
        capacity: 1,
      });
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          postKeyed("/api/v1/appointments", receptionist(branchId), {
            slotId,
            patientId: randomUUID(),
          }),
        ),
      );
      expect(statuses(results)).toEqual([201, ...Array(19).fill(409)]);
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({
        booked_count: 1,
        reserved_count: 0,
      });
      const live = await ctx.db.query(
        `SELECT count(*)::int AS n FROM appointments WHERE slot_id = $1 AND status = 'CONFIRMED'`,
        [slotId],
      );
      expect(live.rows[0].n).toBe(1);
    });

    it("a slot of capacity 3 gives exactly 3 seats to 20 concurrent reservations", async () => {
      const branchId = randomUUID();
      const slotId = await insertSlot(ctx.db, {
        branchId,
        startsAt: daysFromNow(2, 45),
        capacity: 3,
      });
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          postKeyed("/api/v1/slot-reservations", receptionist(branchId), {
            slotId,
            patientId: randomUUID(),
          }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({
        reserved_count: 3,
      });
    });
  });

  it("50 concurrent check-ins at one branch get ticket numbers 1..50 without duplicates", async () => {
    const branchId = randomUUID();
    const doctorId = randomUUID();
    const appts = [];
    for (let i = 0; i < 50; i++) {
      appts.push(
        await insertAppointment(ctx.db, {
          branchId,
          doctorId,
          patientId: randomUUID(),
          startsAt: minutesFromNow(30 + i),
        }),
      );
    }
    const results = await Promise.all(
      appts.map((a) =>
        postKeyed("/api/v1/check-ins", receptionist(branchId), {
          appointmentId: a.appointmentId,
        }),
      ),
    );
    expect(results.filter((r) => r.status !== 201).map((r) => r.body)).toEqual(
      [],
    );
    const numbers = results
      .map((r) => r.body.data.queueTicket.ticketNumber as number)
      .sort((x, y) => x - y);
    expect(numbers).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    const db = await ctx.db.query(
      `SELECT count(*)::int AS n, count(DISTINCT ticket_number)::int AS d, count(DISTINCT ticket_code)::int AS c
       FROM queue_tickets WHERE branch_id = $1`,
      [branchId],
    );
    expect(db.rows[0]).toEqual({ n: 50, d: 50, c: 50 });
  });

  describe("Idempotency-Key: concurrent and repeated requests with one key make one record", () => {
    /** Sends the same request 5 times at once and once more afterwards; then the key with another payload. */
    const exercise = async (
      path: string,
      auth: string,
      body: object,
      otherBody: object,
      idOf: (r: request.Response) => string,
    ): Promise<string> => {
      const key = idemKey();
      const burst = await Promise.all(
        Array.from({ length: 5 }, () => postKeyed(path, auth, body, key)),
      );
      const replay = await postKeyed(path, auth, body, key);
      const all = [...burst, replay];
      expect(all.map((r) => r.status)).toEqual(Array(6).fill(201));
      const ids = new Set(all.map(idOf));
      expect(ids.size).toBe(1);
      expect(all.map((r) => r.body.data)).toEqual(
        Array(6).fill(all[0].body.data),
      );
      const reused = await postKeyed(path, auth, otherBody, key).expect(409);
      expect(reused.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      return [...ids][0];
    };

    it("createSlotReservation", async () => {
      const branchId = randomUUID();
      const slotId = await insertSlot(ctx.db, {
        branchId,
        startsAt: daysFromNow(3, 15),
        capacity: 5,
      });
      const patientId = randomUUID();
      await exercise(
        "/api/v1/slot-reservations",
        receptionist(branchId, randomUUID()),
        { slotId, patientId },
        { slotId, patientId: randomUUID() },
        (r) => r.body.data.reservationId,
      );
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({
        reserved_count: 1,
      });
    });

    it("createAppointment", async () => {
      const branchId = randomUUID();
      const slotId = await insertSlot(ctx.db, {
        branchId,
        startsAt: daysFromNow(3, 30),
        capacity: 5,
      });
      const patientId = randomUUID();
      await exercise(
        "/api/v1/appointments",
        receptionist(branchId, randomUUID()),
        { slotId, patientId },
        { slotId, patientId, note: "khác" },
        (r) => r.body.data.appointmentId,
      );
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({
        booked_count: 1,
      });
    });

    it("checkInPatient", async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      const a = await insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId: randomUUID(),
        startsAt: minutesFromNow(30),
      });
      const other = await insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId: randomUUID(),
        startsAt: minutesFromNow(40),
      });
      await exercise(
        "/api/v1/check-ins",
        receptionist(branchId, randomUUID()),
        { appointmentId: a.appointmentId },
        { appointmentId: other.appointmentId },
        (r) => r.body.data.checkInId,
      );
      const t = await ctx.db.query(
        `SELECT count(*)::int AS n FROM queue_tickets WHERE appointment_id = $1`,
        [a.appointmentId],
      );
      expect(t.rows[0].n).toBe(1);
    });

    it("registerWalkIn", async () => {
      const branchId = randomUUID();
      const doctorId = randomUUID();
      await insertSlot(ctx.db, {
        branchId,
        doctorId,
        startsAt: minutesFromNow(120),
      }); // doctor active today
      const patientId = randomUUID();
      await exercise(
        "/api/v1/walk-ins",
        receptionist(branchId, randomUUID()),
        { patientId, branchId, requestedDoctorId: doctorId },
        { patientId: randomUUID(), branchId, requestedDoctorId: doctorId },
        (r) => r.body.data.queueTicket.queueTicketId,
      );
      const t = await ctx.db.query(
        `SELECT count(*)::int AS n FROM queue_tickets WHERE patient_id = $1`,
        [patientId],
      );
      expect(t.rows[0].n).toBe(1);
    });
  });

  describe("grace period of 15 minutes", () => {
    const lateBy = (seconds: number) => minutesFromNow(-seconds / 60);
    const historyOf = async (appointmentId: string) =>
      (
        await ctx.db.query(
          `SELECT action_code, from_status, to_status FROM appointment_status_history WHERE appointment_id = $1`,
          [appointmentId],
        )
      ).rows;

    it("14:59 late: checked in as LATE_WITHIN_GRACE with the late priority 200", async () => {
      const branchId = randomUUID();
      const a = await insertAppointment(ctx.db, {
        branchId,
        patientId: randomUUID(),
        startsAt: lateBy(14 * 60 + 59),
      });
      const res = await postKeyed("/api/v1/check-ins", receptionist(branchId), {
        appointmentId: a.appointmentId,
      }).expect(201);
      expect(res.body.data.arrivalType).toBe("LATE_WITHIN_GRACE");
      expect(res.body.data.queueTicket.priorityScore).toBe(200);
      expect(await historyOf(a.appointmentId)).toEqual([
        {
          action_code: "CHECKED_IN",
          from_status: "CONFIRMED",
          to_status: "CONFIRMED",
        },
      ]);
    });

    it("15:01 late: 422 GRACE_PERIOD_EXCEEDED, appointment EXPIRED with NO_SHOW history, no ticket", async () => {
      const branchId = randomUUID();
      const a = await insertAppointment(ctx.db, {
        branchId,
        patientId: randomUUID(),
        startsAt: lateBy(15 * 60 + 1),
      });
      const res = await postKeyed("/api/v1/check-ins", receptionist(branchId), {
        appointmentId: a.appointmentId,
      }).expect(422);
      expect(res.body.code).toBe("GRACE_PERIOD_EXCEEDED");
      const row = await ctx.db.query(
        `SELECT status FROM appointments WHERE appointment_id = $1`,
        [a.appointmentId],
      );
      expect(row.rows[0].status).toBe("EXPIRED");
      expect(await historyOf(a.appointmentId)).toEqual([
        {
          action_code: "NO_SHOW",
          from_status: "CONFIRMED",
          to_status: "EXPIRED",
        },
      ]);
      const t = await ctx.db.query(
        `SELECT count(*)::int AS n FROM queue_tickets WHERE appointment_id = $1`,
        [a.appointmentId],
      );
      expect(t.rows[0].n).toBe(0);
    });
  });

  it("the REST queue snapshot follows priority DESC, checkedInAt ASC, ticketNumber ASC and call-next takes position 1", async () => {
    const branchId = randomUUID();
    const doctorId = randomUUID();
    await insertSlot(ctx.db, {
      branchId,
      doctorId,
      startsAt: minutesFromNow(180),
    }); // doctor active today
    const desk = receptionist(branchId);
    const checkIn = async (minutes: number) => {
      const a = await insertAppointment(ctx.db, {
        branchId,
        doctorId,
        patientId: randomUUID(),
        startsAt: minutesFromNow(minutes),
      });
      return (
        await postKeyed("/api/v1/check-ins", desk, {
          appointmentId: a.appointmentId,
        }).expect(201)
      ).body.data.queueTicket as Ticket;
    };
    const walkIn = async () =>
      (
        await postKeyed("/api/v1/walk-ins", desk, {
          patientId: randomUUID(),
          branchId,
          requestedDoctorId: doctorId,
        }).expect(201)
      ).body.data.queueTicket as Ticket;
    // Mixed arrivals: walk-in, late, on time, walk-in, on time, late.
    const created = [
      await walkIn(),
      await checkIn(-5),
      await checkIn(30),
      await walkIn(),
      await checkIn(45),
      await checkIn(-10),
    ];
    const snapshot = async () =>
      (
        await http()
          .get(`/api/v1/queue-tickets?doctorId=${doctorId}`)
          .set("Authorization", desk)
          .expect(200)
      ).body.data as Ticket[];

    const q = await snapshot();
    const expected = [...created].sort(
      (x, y) =>
        y.priorityScore - x.priorityScore ||
        Date.parse(x.checkedInAt) - Date.parse(y.checkedInAt) ||
        x.ticketNumber - y.ticketNumber,
    );
    expect(q.map((t) => t.queueTicketId)).toEqual(
      expected.map((t) => t.queueTicketId),
    );
    expect(q.map((t) => t.priorityScore)).toEqual([
      300, 300, 200, 200, 100, 100,
    ]);
    expect(q.map((t) => [t.position, t.estimatedWaitMinutes])).toEqual(
      q.map((_, i) => [i + 1, i * AVERAGE_MINUTES]),
    );

    // Calling anyone but the head conflicts; call-next takes exactly the snapshot's position 1.
    const notHead = await http()
      .post(`/api/v1/queue-tickets/${q[1].queueTicketId}/call`)
      .set("Authorization", doctor(doctorId))
      .expect(409);
    expect(notHead.body.code).toBe("QUEUE_ORDER_CONFLICT");
    const called = await http()
      .post("/api/v1/queue-tickets/call-next")
      .set("Authorization", doctor(doctorId))
      .expect(200);
    expect(called.body.data.queueTicketId).toBe(q[0].queueTicketId);

    // The rest move up by one, in the same order; the visit in the room now adds one consultation to every wait.
    const after = await snapshot();
    expect(
      after
        .filter((t) => t.position !== null)
        .map((t) => [t.queueTicketId, t.position, t.estimatedWaitMinutes]),
    ).toEqual(
      q
        .slice(1)
        .map((t, i) => [t.queueTicketId, i + 1, (i + 1) * AVERAGE_MINUTES]),
    );
  });
});
