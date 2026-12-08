/*
 * E2E tests for issue #32 against a real RabbitMQ (RABBITMQ_URL) and an empty, disposable database:
 * outbox publisher (confirm, retry/backoff, lease, dead letter) and the DoctorScheduleChanged consumer
 * (dedupe, poison message, retry then dead letter).
 */
import * as amqp from 'amqplib';
import { randomUUID } from 'crypto';
import * as request from 'supertest';
import { DoctorScheduleConsumer } from '../src/events/doctor-schedule.consumer';
import { OutboxPublisher } from '../src/events/outbox.publisher';
import { OutboxService } from '../src/events/outbox.service';
import { ScheduleSyncService } from '../src/events/schedule-sync.service';
import {
  bearer,
  daysFromNow,
  idemKey,
  insertSlot,
  outboxFor,
  OutboxRow,
  startApp,
  TestContext,
  upsertBookingPolicy,
} from './helpers';

const SCHEDULE_KEY = 'provider.doctor.schedule.changed.v1';

/** Polls a queue until a message arrives or `ms` passes. */
async function nextMessage(ch: amqp.Channel, queue: string, ms = 5000): Promise<amqp.GetMessage | undefined> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const m = await ch.get(queue, { noAck: true });
    if (m) return m;
    await new Promise((r) => setTimeout(r, 50));
  }
  return undefined;
}

async function eventually<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 5000): Promise<T> {
  const until = Date.now() + ms;
  let v = await read();
  while (!done(v) && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 50));
    v = await read();
  }
  return v;
}

describe('Events over RabbitMQ (#32)', () => {
  let ctx: TestContext;
  let publisher: OutboxPublisher;
  let conn: amqp.ChannelModel;
  let ch: amqp.Channel;
  const http = () => request(ctx.app.getHttpServer());

  const row = async (eventId: string): Promise<OutboxRow> =>
    (await ctx.db.query<OutboxRow>(`SELECT * FROM outbox_events WHERE event_id = $1`, [eventId])).rows[0];
  /** Writes one outbox row through OutboxService, as a business transaction would. */
  const enqueue = (routingKey: string) =>
    ctx.db.withTransaction(async (client) => {
      const aggregateId = randomUUID();
      await ctx.app
        .get(OutboxService)
        .enqueue(client, { aggregateType: 'APPOINTMENT', aggregateId, routingKey, data: { probe: true } });
      return (
        await client.query<{ event_id: string }>(`SELECT event_id FROM outbox_events WHERE aggregate_id = $1`, [aggregateId])
      ).rows[0].event_id;
    });
  /** A queue bound to the exchange for these routing keys, deleted when the connection closes. */
  const bindQueue = async (...keys: string[]) => {
    const q = await ch.assertQueue('', { exclusive: true });
    for (const k of keys) await ch.bindQueue(q.queue, ctx.config.events.exchange, k);
    return q.queue;
  };

  beforeAll(async () => {
    ctx = await startApp();
    publisher = ctx.app.get(OutboxPublisher);
    await upsertBookingPolicy(ctx.db);
    await ctx.db.query(`DELETE FROM outbox_events`); // rows of earlier spec files would join the batches
    conn = await amqp.connect(ctx.config.events.rabbitmqUrl);
    ch = await conn.createChannel();
    await ch.assertExchange(ctx.config.events.exchange, 'topic', { durable: true });
  });
  afterAll(async () => {
    await conn.close();
    await ctx.app.close();
  });

  describe('outbox publisher', () => {
    it('publishes a booking event with confirm and marks the row published', async () => {
      const queue = await bindQueue('scheduling.appointment.created.v1');
      const slotId = await insertSlot(ctx.db, { branchId: randomUUID(), startsAt: daysFromNow(3) });
      const desk = bearer(ctx.config, { roles: ['ADMIN'], permissions: ['appointment.create.on_behalf'] });
      const res = await http()
        .post('/api/v1/appointments')
        .set('Authorization', desk)
        .set('Idempotency-Key', idemKey())
        .set('x-trace-id', 'trace-broker-1')
        .send({ slotId, patientId: randomUUID() })
        .expect(201);
      const [pending] = await outboxFor(ctx.db, res.body.data.appointmentId);

      expect(await publisher.processBatch()).toEqual({ published: 1, failed: 0 });
      const msg = await nextMessage(ch, queue);
      expect(msg).toBeDefined();
      expect(JSON.parse(msg!.content.toString())).toEqual(pending.payload);
      expect(msg!.fields.routingKey).toBe('scheduling.appointment.created.v1');
      expect(msg!.properties).toMatchObject({
        messageId: pending.event_id,
        correlationId: 'trace-broker-1',
        contentType: 'application/json',
        deliveryMode: 2,
        headers: expect.objectContaining({ 'x-event-id': pending.event_id, 'x-correlation-id': 'trace-broker-1' }),
      });
      const done = await row(pending.event_id);
      expect(done).toMatchObject({ publish_attempts: 1, locked_by: null, last_error: null });
      expect(done.published_at).not.toBeNull();
      expect(await publisher.processBatch()).toEqual({ published: 0, failed: 0 });
    });

    it('keeps the row when the broker is down, backs off, and a restarted app publishes it', async () => {
      const queue = await bindQueue('scheduling.appointment.cancelled.v1');
      const down = await startApp((c) => {
        c.events.rabbitmqUrl = 'amqp://nobody:nothing@127.0.0.1:1';
      });
      try {
        const eventId = await enqueue('scheduling.appointment.cancelled.v1');
        expect(await down.app.get(OutboxPublisher).processBatch()).toEqual({ published: 0, failed: 1 });
        const failed = await row(eventId);
        expect(failed).toMatchObject({ publish_attempts: 1, published_at: null, locked_by: null });
        expect(failed.last_error).toMatch(/ECONNREFUSED|connect/i);
        const delay = (failed.available_at.getTime() - Date.now()) / 1000;
        const first = ctx.config.events.outbox.backoffSeconds[0];
        expect(delay).toBeGreaterThan(first - 2);
        expect(delay).toBeLessThanOrEqual(first);

        // Not due yet: nothing to do. Once due, the healthy app (a restart) publishes it.
        expect(await publisher.processBatch()).toEqual({ published: 0, failed: 0 });
        await ctx.db.query(`UPDATE outbox_events SET available_at = now() WHERE event_id = $1`, [eventId]);
        expect(await publisher.processBatch()).toEqual({ published: 1, failed: 0 });
        expect((await nextMessage(ch, queue))?.properties.messageId).toBe(eventId);
        expect(await row(eventId)).toMatchObject({ publish_attempts: 2, last_error: null });
      } finally {
        await down.app.close();
      }
    });

    it('retries an unroutable event and dead-letters it after the last backoff step', async () => {
      const dlq = ctx.config.events.outbox.deadLetterQueue;
      await ch.assertQueue(dlq, { durable: true });
      await ch.purgeQueue(dlq);
      const eventId = await enqueue('scheduling.test.unroutable.v1');

      expect(await publisher.processBatch()).toEqual({ published: 0, failed: 1 });
      expect((await row(eventId)).last_error).toMatch(/unroutable/);

      const steps = ctx.config.events.outbox.backoffSeconds.length;
      await ctx.db.query(`UPDATE outbox_events SET publish_attempts = $2, available_at = now() WHERE event_id = $1`, [
        eventId,
        steps,
      ]);
      expect(await publisher.processBatch()).toEqual({ published: 0, failed: 1 });
      const dead = await row(eventId);
      expect(dead.publish_attempts).toBe(steps + 1);
      expect(dead.last_error).toMatch(/^DEAD: .*unroutable/);
      expect(dead.available_at as unknown).toBe(Infinity); // pg maps timestamptz 'infinity' to Infinity
      expect(await publisher.processBatch()).toEqual({ published: 0, failed: 0 });

      const copy = await nextMessage(ch, dlq);
      expect(copy?.properties.messageId).toBe(eventId);
      expect(copy?.properties.headers).toMatchObject({ 'x-original-routing-key': 'scheduling.test.unroutable.v1' });
    });

    it('skips rows leased by another worker until the lease expires', async () => {
      const queue = await bindQueue('scheduling.appointment.expired.v1');
      const eventId = await enqueue('scheduling.appointment.expired.v1');
      await ctx.db.query(
        `UPDATE outbox_events SET locked_by = 'other-worker', locked_until = now() + interval '1 minute' WHERE event_id = $1`,
        [eventId],
      );
      expect(await publisher.processBatch()).toEqual({ published: 0, failed: 0 });
      await ctx.db.query(`UPDATE outbox_events SET locked_until = now() - interval '1 second' WHERE event_id = $1`, [eventId]);
      expect(await publisher.processBatch()).toEqual({ published: 1, failed: 0 });
      expect((await nextMessage(ch, queue))?.properties.messageId).toBe(eventId);
    });
  });

  describe('DoctorScheduleChanged consumer', () => {
    let consumerCtx: TestContext;
    const suffix = randomUUID().slice(0, 8);

    const envelope = (scheduleId: string, doctorId: string, startsAt: string, scheduleVersion = 1) => ({
      eventId: randomUUID(),
      eventType: SCHEDULE_KEY,
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      producer: 'PROVIDER_SERVICE',
      correlationId: `corr-${suffix}`,
      aggregateId: scheduleId,
      aggregateVersion: scheduleVersion,
      data: {
        doctorId,
        scheduleId,
        branchId: randomUUID(),
        specialtyId: randomUUID(),
        startsAt,
        endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(),
        changeType: 'PUBLISHED',
        scheduleVersion,
      },
    });
    const publish = (body: object | string, headers: Record<string, unknown> = {}) =>
      ch.publish(ctx.config.events.exchange, SCHEDULE_KEY, Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), {
        persistent: true,
        contentType: 'application/json',
        headers,
      });
    const slotCount = async (doctorId: string) =>
      (await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM slots WHERE doctor_id = $1`, [doctorId])).rows[0].n;

    beforeAll(async () => {
      consumerCtx = await startApp((c) => {
        const s = c.events.scheduleConsumer;
        s.queue = `${s.queue}.test-${suffix}`;
        s.retryQueue = `${s.retryQueue}.test-${suffix}`;
        s.deadLetterQueue = `${s.deadLetterQueue}.test-${suffix}`;
        s.retryDelaysMs = [50, 50];
      });
      await consumerCtx.app.get(DoctorScheduleConsumer).start();
    });
    afterAll(async () => {
      const s = consumerCtx.config.events.scheduleConsumer;
      await consumerCtx.app.close();
      for (const q of [s.queue, s.retryQueue, s.deadLetterQueue]) await ch.deleteQueue(q);
    });

    it('creates slots from a published schedule and processes a redelivered event once', async () => {
      const doctorId = randomUUID();
      const e = envelope(randomUUID(), doctorId, daysFromNow(6));
      publish(e);
      expect(
        await eventually(
          () => slotCount(doctorId),
          (n) => n === 2,
        ),
      ).toBe(2);
      publish(e);
      publish(envelope(e.data.scheduleId, doctorId, daysFromNow(6), 1)); // same version, new eventId: stale
      const inbox = await eventually(
        () => ctx.db.query(`SELECT processing_status FROM inbox_messages WHERE event_id = $1`, [e.eventId]),
        (r) => r.rows.length === 1,
      );
      expect(inbox.rows).toEqual([{ processing_status: 'PROCESSED' }]);
      const stale = await eventually(
        () =>
          ctx.db.query(
            `SELECT count(*)::int AS n FROM inbox_messages i WHERE i.processing_status = 'STALE' AND i.event_type = $1
               AND i.received_at > now() - interval '1 minute'`,
            [SCHEDULE_KEY],
          ),
        (r) => r.rows[0].n >= 1,
      );
      expect(stale.rows[0].n).toBeGreaterThanOrEqual(1);
      expect(await slotCount(doctorId)).toBe(2);
    });

    it('closing the app while the consumer is still connecting waits for it and leaves nothing behind', async () => {
      const queue = `q.scheduling.shutdown-race.${randomUUID().slice(0, 8)}`;
      const queues = [queue, `${queue}.retry`, `${queue}.dlq`];
      await ch.assertQueue(queue, { durable: true });
      const racing = await startApp((c) => {
        c.events.scheduleConsumer.enabled = true;
        c.events.scheduleConsumer.queue = queue;
        c.events.scheduleConsumer.retryQueue = queues[1];
        c.events.scheduleConsumer.deadLetterQueue = queues[2];
      });
      await racing.app.close(); // onModuleInit started connecting; close() returns only once that start is over (#201)
      expect((await ch.checkQueue(queue)).consumerCount).toBe(0); // and it did not become a live consumer (#178)

      // Nothing of the consumer runs after close(): queues removed now are not declared again.
      for (const q of queues) await ch.deleteQueue(q);
      await new Promise((r) => setTimeout(r, 500));
      for (const q of queues) {
        const probe = await conn.createChannel();
        probe.on('error', () => undefined); // a failed checkQueue closes the channel
        await expect(probe.checkQueue(q)).rejects.toThrow(/NOT_FOUND/);
      }
    });

    it('onModuleDestroy waits for a start that is still connecting and closes what it opened (#201)', async () => {
      const config = {
        ...ctx.config,
        events: { ...ctx.config.events, scheduleConsumer: { ...ctx.config.events.scheduleConsumer, enabled: true } },
      };
      // Hold amqp.connect until onModuleDestroy has been called, so shutdown always lands mid-start.
      const amqplib = require('amqplib') as typeof amqp; // the module object the consumer reads connect from
      const realConnect = amqplib.connect;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let closed = false;
      const connect = jest.spyOn(amqplib, 'connect').mockImplementation(async (url, options) => {
        await gate;
        const opened = await realConnect(url, options);
        opened.on('close', () => (closed = true));
        return opened;
      });
      try {
        const consumer = new DoctorScheduleConsumer(ctx.app.get(ScheduleSyncService), config);
        consumer.onModuleInit();
        let destroyed = false;
        const destroying = consumer.onModuleDestroy().then(() => (destroyed = true));
        await new Promise((r) => setTimeout(r, 100));
        expect(destroyed).toBe(false); // still waiting for the start in progress

        release();
        await destroying;
        expect(connect).toHaveBeenCalledWith(config.events.rabbitmqUrl, { timeout: config.events.connectTimeoutMs });
        expect(closed).toBe(true); // the connection opened by that start is closed before destroy returns
      } finally {
        connect.mockRestore();
      }
    });

    it('sends a poison message straight to the dead-letter queue', async () => {
      const dlq = consumerCtx.config.events.scheduleConsumer.deadLetterQueue;
      publish('{not json');
      const dead = await nextMessage(ch, dlq);
      expect(dead?.content.toString()).toBe('{not json');
      expect(dead?.properties.headers).toMatchObject({ 'x-dead-letter-reason': 'body is not valid JSON' });
    });

    it('retries a failing event with backoff, then dead-letters it; nothing is half-written', async () => {
      const dlq = consumerCtx.config.events.scheduleConsumer.deadLetterQueue;
      const doctorId = randomUUID();
      const e = envelope(randomUUID(), doctorId, daysFromNow(7));
      await ctx.db.query(`DELETE FROM booking_policies WHERE policy_name = 'DEFAULT'`); // slot generation now fails
      try {
        publish(e);
        const dead = await nextMessage(ch, dlq, 8000);
        expect(JSON.parse(dead!.content.toString()).eventId).toBe(e.eventId);
        expect(dead!.properties.headers).toMatchObject({
          'x-retry-count': consumerCtx.config.events.scheduleConsumer.retryDelaysMs.length,
          'x-dead-letter-reason': expect.stringMatching(/booking policy/i),
        });
      } finally {
        await upsertBookingPolicy(ctx.db);
      }
      expect(await slotCount(doctorId)).toBe(0);
      expect((await ctx.db.query(`SELECT 1 FROM inbox_messages WHERE event_id = $1`, [e.eventId])).rows).toHaveLength(0);
      expect(
        (await ctx.db.query(`SELECT 1 FROM provider_schedules WHERE schedule_id = $1`, [e.data.scheduleId])).rows,
      ).toHaveLength(0);
    });
  });
});
