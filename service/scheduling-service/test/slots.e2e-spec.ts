/*
 * E2E tests for issue #28: public slot reads and changeSlotStatus.
 * Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { bearer, insertSlot, slotCounts, startApp, TestContext } from './helpers';

const SLOT_FIELDS = [
  'bookedCount',
  'branchId',
  'capacity',
  'createdAt',
  'doctorId',
  'endsAt',
  'remainingCapacity',
  'reservedCount',
  'roomId',
  'shiftId',
  'slotId',
  'specialtyId',
  'startsAt',
  'status',
  'updatedAt',
];

describe('Slots API (#28)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await startApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('getSlotAvailability (public)', () => {
    const branchId = randomUUID();
    const doctorId = randomUUID();
    const specialtyId = randomUUID();
    const ids: Record<string, string> = {};
    const base = { branchId, doctorId, specialtyId };

    beforeAll(async () => {
      ids.morning = await insertSlot(ctx.db, { ...base, startsAt: '2027-03-10T02:00:00Z' }); // 09:00 VN, 10/3
      ids.partly = await insertSlot(ctx.db, { ...base, startsAt: '2027-03-10T02:15:00Z', capacity: 2, bookedCount: 1 });
      await insertSlot(ctx.db, { ...base, startsAt: '2027-03-10T02:30:00Z', bookedCount: 1 }); // full
      await insertSlot(ctx.db, { ...base, startsAt: '2027-03-10T02:45:00Z', capacity: 2, reservedCount: 2 }); // held
      await insertSlot(ctx.db, { ...base, startsAt: '2027-03-10T03:00:00Z', status: 'CLOSED' });
      await insertSlot(ctx.db, { ...base, startsAt: '2026-06-01T02:00:00Z' }); // past
      ids.lateNight = await insertSlot(ctx.db, { ...base, startsAt: '2027-03-10T17:30:00Z' }); // 00:30 VN, 11/3
    });

    const avail = (query: Record<string, string | number>) => http().get('/api/v1/slots/availability').query(query);
    const range = { doctorId, fromDate: '2026-01-01', toDate: '2027-03-31' };

    it('returns only OPEN future slots with free capacity, grouped by local date and doctor', async () => {
      const res = await avail(range).expect(200);
      expect(res.body.data).toEqual([
        {
          date: '2027-03-10',
          branchId,
          doctorId,
          specialtyId,
          slots: [
            { slotId: ids.morning, roomId: null, startsAt: '2027-03-10T02:00:00.000Z', endsAt: '2027-03-10T02:15:00.000Z', remainingCapacity: 1 },
            { slotId: ids.partly, roomId: null, startsAt: '2027-03-10T02:15:00.000Z', endsAt: '2027-03-10T02:30:00.000Z', remainingCapacity: 1 },
          ],
        },
        {
          date: '2027-03-11',
          branchId,
          doctorId,
          specialtyId,
          slots: [
            { slotId: ids.lateNight, roomId: null, startsAt: '2027-03-10T17:30:00.000Z', endsAt: '2027-03-10T17:45:00.000Z', remainingCapacity: 1 },
          ],
        },
      ]);
      expect(res.body.meta).toEqual({ page: 0, size: ctx.config.pagination.defaultSize, totalElements: 2, totalPages: 1 });
      expect(JSON.stringify(res.body)).not.toMatch(/patient|appointment/i);
    });

    it('filters by local date range, specialty and branch', async () => {
      const day = await avail({ doctorId, fromDate: '2027-03-11', toDate: '2027-03-11' }).expect(200);
      expect(day.body.data.map((g: { date: string }) => g.date)).toEqual(['2027-03-11']);
      const other = await avail({ ...range, specialtyId: randomUUID() }).expect(200);
      expect(other.body).toMatchObject({ data: [], meta: { totalElements: 0, totalPages: 0 } });
      const branch = await avail({ ...range, branchId }).expect(200);
      expect(branch.body.meta.totalElements).toBe(2);
    });

    it('paginates groups and sorts by date descending', async () => {
      const page = await avail({ ...range, size: 1, page: 1 }).expect(200);
      expect(page.body.data.map((g: { date: string }) => g.date)).toEqual(['2027-03-11']);
      expect(page.body.meta).toEqual({ page: 1, size: 1, totalElements: 2, totalPages: 2 });
      const desc = await avail({ ...range, sort: 'date,desc' }).expect(200);
      expect(desc.body.data[0].date).toBe('2027-03-11');
    });

    it.each([
      ['toDate before fromDate', { fromDate: '2027-03-11', toDate: '2027-03-10' }, 'toDate'],
      ['missing fromDate', { toDate: '2027-03-10' }, 'fromDate'],
      ['malformed date', { fromDate: '10/03/2027', toDate: '2027-03-10' }, 'fromDate'],
      ['unsupported sort', { fromDate: '2027-03-10', toDate: '2027-03-10', sort: 'doctorId,asc' }, 'sort'],
      ['unknown parameter', { fromDate: '2027-03-10', toDate: '2027-03-10', patientId: randomUUID() }, 'patientId'],
    ])('rejects %s with 422', async (_label, query, field) => {
      const res = await avail(query).expect(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.errors.map((e: { field: string }) => e.field)).toContain(field);
    });
  });

  describe('listSlots and getSlot (public)', () => {
    const branchId = randomUUID();
    const doctorId = randomUUID();
    let openId: string;
    let closedId: string;

    beforeAll(async () => {
      openId = await insertSlot(ctx.db, { branchId, doctorId, startsAt: '2027-04-01T02:00:00Z', capacity: 3, bookedCount: 1, reservedCount: 1 });
      closedId = await insertSlot(ctx.db, { branchId, doctorId, startsAt: '2027-04-01T02:15:00Z', status: 'CLOSED' });
    });

    it('lists slots of every status, oldest first, with contract fields', async () => {
      const res = await http().get('/api/v1/slots').query({ doctorId }).expect(200);
      expect(res.body.data.map((s: { slotId: string }) => s.slotId)).toEqual([openId, closedId]);
      expect(Object.keys(res.body.data[0]).sort()).toEqual(SLOT_FIELDS);
      expect(res.body.data[0]).toMatchObject({ capacity: 3, bookedCount: 1, reservedCount: 1, remainingCapacity: 1, status: 'OPEN' });
    });

    it('filters by status and time window, sorts descending', async () => {
      const closed = await http().get('/api/v1/slots').query({ doctorId, status: 'CLOSED' }).expect(200);
      expect(closed.body.data.map((s: { slotId: string }) => s.slotId)).toEqual([closedId]);
      const window = await http()
        .get('/api/v1/slots')
        .query({ doctorId, from: '2027-04-01T02:10:00Z', to: '2027-04-01T03:00:00Z' })
        .expect(200);
      expect(window.body.meta.totalElements).toBe(1);
      const desc = await http().get('/api/v1/slots').query({ doctorId, sort: 'startsAt,desc' }).expect(200);
      expect(desc.body.data[0].slotId).toBe(closedId);
    });

    it('rejects an unknown status with 422', async () => {
      await http().get('/api/v1/slots').query({ status: 'BOOKED' }).expect(422);
    });

    it('gets one slot, 404 when missing, 400 when the id is not a UUID', async () => {
      const res = await http().get(`/api/v1/slots/${openId}`).expect(200);
      expect(res.body.data.slotId).toBe(openId);
      const missing = await http().get(`/api/v1/slots/${randomUUID()}`).expect(404);
      expect(missing.body.code).toBe('RESOURCE_NOT_FOUND');
      await http().get('/api/v1/slots/not-a-uuid').expect(400);
    });
  });

  describe('changeSlotStatus', () => {
    const branchId = randomUUID();
    const admin = () => bearer(ctx.config, { permissions: ['slot.manage'] });
    const patch = (slotId: string, body: object, auth: string = admin()) =>
      http().patch(`/api/v1/slots/${slotId}/status`).set('Authorization', auth).send(body);

    it('requires a token (401) and slot.manage (403)', async () => {
      const slotId = await insertSlot(ctx.db, { branchId, startsAt: '2027-05-01T02:00:00Z' });
      await http().patch(`/api/v1/slots/${slotId}/status`).send({ status: 'CLOSED' }).expect(401);
      await patch(slotId, { status: 'CLOSED' }, bearer(ctx.config, { permissions: ['appointment.manage'] })).expect(403);
      expect((await slotCounts(ctx.db, slotId)).slot_status).toBe('OPEN');
    });

    it('closes and reopens a slot and audits each change', async () => {
      const slotId = await insertSlot(ctx.db, { branchId, startsAt: '2027-05-01T02:15:00Z' });
      const closed = await patch(slotId, { status: 'CLOSED', reason: 'Bác sĩ họp' }).expect(200);
      expect(closed.body.data).toMatchObject({ slotId, status: 'CLOSED' });
      await patch(slotId, { status: 'OPEN' }).expect(200);
      const audit = await ctx.db.query(
        `SELECT action, resource_type, detail FROM scheduling_audit_logs WHERE resource_id = $1 ORDER BY occurred_at`,
        [slotId],
      );
      expect(audit.rows.map((r) => [r.action, r.detail.from, r.detail.to])).toEqual([
        ['SLOT_STATUS_CHANGED', 'OPEN', 'CLOSED'],
        ['SLOT_STATUS_CHANGED', 'CLOSED', 'OPEN'],
      ]);
      expect(audit.rows[0]).toMatchObject({ resource_type: 'SLOT', detail: { reason: 'Bác sĩ họp' } });
    });

    it('cancelling releases HELD reservations; CANCELLED is final', async () => {
      const slotId = await insertSlot(ctx.db, { branchId, startsAt: '2027-05-01T02:30:00Z', capacity: 2, reservedCount: 1 });
      const held = await ctx.db.query<{ reservation_id: string }>(
        `INSERT INTO reservations (slot_id, patient_id, reserved_at, expires_at)
         VALUES ($1, gen_random_uuid(), now(), now() + interval '5 minutes') RETURNING reservation_id`,
        [slotId],
      );
      await patch(slotId, { status: 'CANCELLED', reason: 'Bác sĩ nghỉ' }).expect(200);
      expect(await slotCounts(ctx.db, slotId)).toMatchObject({ slot_status: 'CANCELLED', reserved_count: 0 });
      const r = await ctx.db.query(`SELECT reservation_status, cancellation_reason FROM reservations WHERE reservation_id = $1`, [
        held.rows[0].reservation_id,
      ]);
      expect(r.rows[0]).toEqual({ reservation_status: 'RELEASED', cancellation_reason: 'SLOT_CANCELLED' });

      const again = await patch(slotId, { status: 'OPEN' }).expect(409);
      expect(again.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('rejects a no-op change and closing a slot with bookings (409)', async () => {
      const open = await insertSlot(ctx.db, { branchId, startsAt: '2027-05-01T02:45:00Z' });
      expect((await patch(open, { status: 'OPEN' }).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      const booked = await insertSlot(ctx.db, { branchId, startsAt: '2027-05-01T03:00:00Z', bookedCount: 1 });
      expect((await patch(booked, { status: 'CLOSED' }).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');
      await patch(booked, { status: 'CANCELLED' }).expect(409);
    });

    it('validates the body (422) and the slot id (404)', async () => {
      const slotId = await insertSlot(ctx.db, { branchId, startsAt: '2027-05-01T03:15:00Z' });
      await patch(slotId, { status: 'BOOKED' }).expect(422);
      await patch(slotId, { status: 'CLOSED', reason: 'x'.repeat(501) }).expect(422);
      await patch(randomUUID(), { status: 'CLOSED' }).expect(404);
    });
  });
});

describe('public slot rate limiting (#28)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    process.env.RATE_LIMIT_MAX = '2';
    ctx = await startApp();
  });
  afterAll(async () => {
    delete process.env.RATE_LIMIT_MAX;
    await ctx.app.close();
  });

  it('returns 429 with Retry-After after the per-IP limit', async () => {
    const server = ctx.app.getHttpServer();
    await request(server).get('/api/v1/slots');
    await request(server).get('/api/v1/slots');
    const res = await request(server).get('/api/v1/slots').expect(429);
    expect(res.body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});
