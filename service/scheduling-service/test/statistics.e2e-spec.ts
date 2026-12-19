/*
 * E2E tests for statistics operations (F099/F103/F104): appointment daily,
 * queue daily, no-shows and wait times. Run ONLY against an empty, disposable
 * database (see helpers.ts).
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { bearer, insertAppointment, startApp, TestContext } from './helpers';

describe('Statistics API (F099/F103/F104)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  const branchId = randomUUID();
  const otherBranchId = randomUUID();
  const doctorId = randomUUID();
  const patientId = randomUUID();

  const adminStats = () =>
    bearer(ctx.config, {
      roles: ['ADMIN'],
      permissions: ['appointment.read.all', 'queue.statistics.read'],
    });
  const receptionistStats = (branches: string[] = [branchId]) =>
    bearer(ctx.config, {
      branchIds: branches,
      permissions: ['appointment.read.all', 'queue.statistics.read'],
    });
  const noStats = () => bearer(ctx.config, { permissions: [] });

  beforeAll(async () => {
    ctx = await startApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const DAY1 = '2030-01-05';
  const DAY2 = '2030-01-06';
  const RANGE = `fromDate=2030-01-01&toDate=2030-01-31`;

  let ticketSeq = 0;
  async function insertTicket(o: {
    date: string;
    branch?: string;
    doctor?: string;
    status: string;
    checkedInAt: string;
    calledAt?: string | null;
    startedAt?: string | null;
    completedAt?: string | null;
    appointmentId?: string | null;
  }): Promise<string> {
    ticketSeq += 1;
    const r = await ctx.db.query<{ queue_ticket_id: string }>(
      `INSERT INTO queue_tickets (appointment_id, patient_id, doctor_id, branch_id, source, status,
         queue_date, ticket_number, ticket_code, priority_score, checked_in_at, called_at, started_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 300, $10, $11, $12, $13)
       RETURNING queue_ticket_id`,
      [
        o.appointmentId ?? null,
        patientId,
        o.doctor ?? doctorId,
        o.branch ?? branchId,
        o.appointmentId ? 'APPOINTMENT' : 'WALK_IN',
        o.status,
        o.date,
        ticketSeq,
        `T-${ticketSeq}`,
        o.checkedInAt,
        o.calledAt ?? null,
        o.startedAt ?? null,
        o.completedAt ?? null,
      ],
    );
    return r.rows[0].queue_ticket_id;
  }

  it('appointment daily counts by scheduled date and status; GLOBAL scope required', async () => {
    await insertAppointment(ctx.db, {
      branchId, doctorId, patientId,
      startsAt: `${DAY1}T02:00:00.000Z`, appointmentStatus: 'CONFIRMED',
    });
    await insertAppointment(ctx.db, {
      branchId, doctorId, patientId,
      startsAt: `${DAY1}T02:15:00.000Z`, appointmentStatus: 'PENDING',
    });
    await insertAppointment(ctx.db, {
      branchId, doctorId, patientId,
      startsAt: `${DAY2}T02:00:00.000Z`, appointmentStatus: 'CANCELLED',
    });
    await insertAppointment(ctx.db, {
      branchId: otherBranchId, doctorId, patientId,
      startsAt: `${DAY1}T02:30:00.000Z`, appointmentStatus: 'CONFIRMED',
    });

    const res = await http()
      .get(`/api/v1/statistics/appointments/daily?${RANGE}`)
      .set('Authorization', adminStats())
      .expect(200);
    const rows = res.body.data as Array<{
      date: string; branchId: string; totalAppointments: number; byStatus: Record<string, number>;
    }>;
    const day1Mine = rows.find((r) => r.date === DAY1 && r.branchId === branchId);
    expect(day1Mine).toMatchObject({ totalAppointments: 2, byStatus: { CONFIRMED: 1, PENDING: 1 } });
    expect(rows.some((r) => r.branchId === otherBranchId)).toBe(true);

    const filtered = await http()
      .get(`/api/v1/statistics/appointments/daily?${RANGE}&branchId=${branchId}`)
      .set('Authorization', adminStats())
      .expect(200);
    expect((filtered.body.data as unknown[]).every((r) => (r as { branchId: string }).branchId === branchId)).toBe(true);

    // GLOBAL-only operation: a BRANCH-scoped receptionist is rejected even for its own branch.
    await http()
      .get(`/api/v1/statistics/appointments/daily?${RANGE}`)
      .set('Authorization', receptionistStats())
      .expect(403);
    await http()
      .get(`/api/v1/statistics/appointments/daily?fromDate=${DAY2}&toDate=${DAY1}`)
      .set('Authorization', adminStats())
      .expect(422);
    await http()
      .get(`/api/v1/statistics/appointments/daily?${RANGE}`)
      .set('Authorization', noStats())
      .expect(403);
  });

  it('queue daily, wait times and no-shows aggregate the seeded tickets', async () => {
    const doctor2 = randomUUID();
    const { appointmentId: noShowAppointmentId } = await insertAppointment(ctx.db, {
      branchId, doctorId: doctor2, patientId,
      startsAt: `${DAY1}T05:00:00.000Z`, appointmentStatus: 'CONFIRMED',
    });
    await insertAppointment(ctx.db, {
      branchId, doctorId: doctor2, patientId,
      startsAt: `${DAY1}T05:15:00.000Z`, appointmentStatus: 'CONFIRMED',
    });

    await insertTicket({
      date: DAY1, doctor: doctor2, status: 'COMPLETED',
      checkedInAt: `${DAY1}T08:00:00.000Z`, calledAt: `${DAY1}T08:10:00.000Z`,
      startedAt: `${DAY1}T08:15:00.000Z`, completedAt: `${DAY1}T08:35:00.000Z`,
    });
    await insertTicket({
      date: DAY1, doctor: doctor2, status: 'CALLED',
      checkedInAt: `${DAY1}T09:00:00.000Z`, calledAt: `${DAY1}T09:30:00.000Z`,
    });
    await insertTicket({
      date: DAY1, doctor: doctor2, status: 'NO_SHOW', appointmentId: noShowAppointmentId,
      checkedInAt: `${DAY1}T10:00:00.000Z`,
    });
    await insertTicket({
      date: DAY1, doctor: doctor2, status: 'WAITING',
      checkedInAt: `${DAY1}T11:00:00.000Z`,
    });

    const daily = await http()
      .get(`/api/v1/statistics/queues/daily?${RANGE}`)
      .set('Authorization', receptionistStats())
      .expect(200);
    const dailyRow = (daily.body.data as Array<Record<string, unknown>>).find(
      (r) => r.date === DAY1 && r.branchId === branchId,
    );
    expect(dailyRow).toMatchObject({ totalTickets: 4, completedTickets: 1, noShowTickets: 1 });
    expect(Number(dailyRow!.averageWaitMinutes)).toBeCloseTo(20, 5);

    const wait = await http()
      .get(`/api/v1/statistics/queues/wait-times?${RANGE}`)
      .set('Authorization', receptionistStats())
      .expect(200);
    expect(wait.body.data.ticketsSampled).toBe(2);
    expect(Number(wait.body.data.averageWaitMinutes)).toBeCloseTo(20, 5);
    expect(Number(wait.body.data.p50WaitMinutes)).toBeCloseTo(20, 5);
    expect(Number(wait.body.data.p90WaitMinutes)).toBeCloseTo(28, 5);
    expect(Number(wait.body.data.averageServiceMinutes)).toBeCloseTo(20, 5);

    const noShows = await http()
      .get(`/api/v1/statistics/queues/no-shows?${RANGE}&doctorId=${doctor2}`)
      .set('Authorization', receptionistStats())
      .expect(200);
    const noShowRow = (noShows.body.data as Array<Record<string, unknown>>).find(
      (r) => r.date === DAY1 && r.branchId === branchId && r.doctorId === doctor2,
    );
    expect(noShowRow).toMatchObject({ appointmentCount: 2, noShowCount: 1 });
    expect(Number(noShowRow!.noShowRate)).toBeCloseTo(0.5, 5);

    const emptyWait = await http()
      .get('/api/v1/statistics/queues/wait-times?fromDate=2031-01-01&toDate=2031-01-31')
      .set('Authorization', receptionistStats())
      .expect(200);
    expect(emptyWait.body.data).toMatchObject({
      ticketsSampled: 0,
      averageWaitMinutes: null,
      p50WaitMinutes: null,
      p90WaitMinutes: null,
      averageServiceMinutes: null,
    });
  });

  it('receptionist cannot query a branch outside its grant (403)', async () => {
    await http()
      .get(`/api/v1/statistics/queues/daily?${RANGE}&branchId=${otherBranchId}`)
      .set('Authorization', receptionistStats())
      .expect(403);
    await http()
      .get(`/api/v1/statistics/queues/wait-times?${RANGE}&branchId=${otherBranchId}`)
      .set('Authorization', receptionistStats())
      .expect(403);
  });
});
