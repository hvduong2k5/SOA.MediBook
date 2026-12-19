import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as amqp from 'amqplib';
import { randomUUID } from 'crypto';
import { hostname } from 'os';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';

interface ClaimedRow {
  event_id: string;
  event_type: string;
  routing_key: string;
  payload: Record<string, unknown>;
  headers: Record<string, string>;
  publish_attempts: number;
  created_at: Date;
}

export interface BatchResult {
  published: number;
  failed: number;
}

/**
 * Delivers outbox_events to the topic exchange (event-matrix §3): claims due rows with a lease (FOR UPDATE SKIP
 * LOCKED, so several instances can run), publishes with publisher confirms and `mandatory`, and sets published_at only
 * after the broker confirmed. A failure (broker down, timeout, unroutable) backs off per backoffSeconds; after the last
 * step the row is dead (available_at = infinity, last_error "DEAD: …") and a copy goes to the dead-letter queue.
 */
@Injectable()
export class OutboxPublisher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly workerId = `scheduling-${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopping = false;
  private connection?: amqp.ChannelModel;
  private channel?: amqp.ConfirmChannel;
  /** messageIds the broker returned as unroutable; checked when their confirm arrives (return comes first). */
  private readonly returned = new Set<string>();

  constructor(
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (!this.config.events.outbox.enabled) return;
    this.timer = setInterval(() => void this.tick(), this.config.events.outbox.pollIntervalMs);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    const connection = this.connection;
    this.connection = undefined;
    this.channel = undefined;
    await connection?.close().catch(() => undefined);
  }

  /** One claim-and-publish round. */
  async processBatch(): Promise<BatchResult> {
    const rows = await this.claim();
    if (rows.length === 0) return { published: 0, failed: 0 };
    let channel: amqp.ConfirmChannel;
    try {
      channel = await this.connect();
    } catch (err) {
      for (const row of rows) await this.markFailed(row, err, undefined);
      return { published: 0, failed: rows.length };
    }
    const result: BatchResult = { published: 0, failed: 0 };
    for (const row of rows) {
      try {
        await this.publish(channel, row);
        await this.markPublished(row);
        result.published++;
      } catch (err) {
        await this.markFailed(row, err, this.channel);
        result.failed++;
      }
    }
    return result;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.processBatch();
      if (r.failed > 0) this.logger.warn(`outbox: published ${r.published}, failed ${r.failed}`);
    } catch (err) {
      this.logger.error(`outbox publisher failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async claim(): Promise<ClaimedRow[]> {
    const { batchSize, leaseSeconds } = this.config.events.outbox;
    const r = await this.db.query<ClaimedRow>(
      `UPDATE outbox_events o SET locked_by = $1, locked_until = now() + make_interval(secs => $2)
       FROM (
         SELECT event_id FROM outbox_events
         WHERE published_at IS NULL AND available_at <= now() AND (locked_until IS NULL OR locked_until < now())
         ORDER BY available_at, created_at LIMIT $3
         FOR UPDATE SKIP LOCKED
       ) due
       WHERE o.event_id = due.event_id
       RETURNING o.event_id, o.event_type, o.routing_key, o.payload, o.headers, o.publish_attempts, o.created_at`,
      [this.workerId, leaseSeconds, batchSize],
    );
    return r.rows.sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  }

  private async connect(): Promise<amqp.ConfirmChannel> {
    if (this.channel) return this.channel;
    const connection = await amqp.connect(this.config.events.rabbitmqUrl);
    if (this.stopping) {
      // The app shut down while connecting: do not keep the process alive.
      await connection.close().catch(() => undefined);
      throw new Error('outbox publisher is shutting down');
    }
    connection.on('error', (err: Error) => this.logger.warn(`outbox broker connection error: ${err.message}`));
    connection.on('close', () => {
      if (this.connection === connection) {
        this.connection = undefined;
        this.channel = undefined;
      }
    });
    try {
      const channel = await connection.createConfirmChannel();
      channel.on('error', (err: Error) => this.logger.warn(`outbox channel error: ${err.message}`));
      channel.on('close', () => {
        if (this.channel === channel) this.channel = undefined;
      });
      channel.on('return', (msg: amqp.Message) => {
        if (typeof msg.properties.messageId === 'string') this.returned.add(msg.properties.messageId);
      });
      await channel.assertExchange(this.config.events.exchange, 'topic', { durable: true });
      this.connection = connection;
      this.channel = channel;
      return channel;
    } catch (err) {
      await connection.close().catch(() => undefined);
      throw err;
    }
  }

  private publish(channel: amqp.ConfirmChannel, row: ClaimedRow): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('broker did not confirm before the lease ran out')),
        this.config.events.outbox.leaseSeconds * 1000,
      );
      // The confirm callback decides the outcome; back-pressure is bounded by batchSize.
      channel.publish(
        this.config.events.exchange,
        row.routing_key,
        Buffer.from(JSON.stringify(row.payload)),
        {
          persistent: true,
          mandatory: true,
          contentType: 'application/json',
          messageId: row.event_id,
          correlationId: row.headers['x-correlation-id'],
          type: row.event_type,
          headers: row.headers,
        },
        (err) => {
          clearTimeout(timer);
          if (err) return reject(err instanceof Error ? err : new Error(String(err)));
          if (this.returned.delete(row.event_id)) {
            return reject(new Error(`unroutable: no queue is bound to ${row.routing_key}`));
          }
          resolve();
        },
      );
    });
  }

  private async markPublished(row: ClaimedRow): Promise<void> {
    await this.db.query(
      `UPDATE outbox_events SET published_at = now(), publish_attempts = publish_attempts + 1, locked_by = NULL,
         locked_until = NULL, last_error = NULL
       WHERE event_id = $1 AND locked_by = $2`,
      [row.event_id, this.workerId],
    );
  }

  private async markFailed(row: ClaimedRow, err: unknown, channel: amqp.ConfirmChannel | undefined): Promise<void> {
    const backoff = this.config.events.outbox.backoffSeconds;
    const attempts = row.publish_attempts + 1;
    const dead = attempts > backoff.length;
    const reason = describe(err);
    await this.db.query(
      `UPDATE outbox_events SET publish_attempts = $3, locked_by = NULL, locked_until = NULL, last_error = $4,
         available_at = CASE WHEN $5 THEN 'infinity'::timestamptz ELSE now() + make_interval(secs => $6) END
       WHERE event_id = $1 AND locked_by = $2`,
      [row.event_id, this.workerId, attempts, dead ? `DEAD: ${reason}` : reason, dead, dead ? 0 : backoff[attempts - 1]],
    );
    if (!dead) return;
    this.logger.error(`outbox event ${row.event_id} (${row.routing_key}) is dead after ${attempts} attempts: ${reason}`);
    if (channel)
      await this.deadLetter(channel, row, reason).catch((e) => this.logger.error(`outbox DLQ copy failed: ${describe(e)}`));
  }

  /** Copy of a dead event for operators; the outbox row stays the record of truth. */
  private async deadLetter(channel: amqp.ConfirmChannel, row: ClaimedRow, reason: string): Promise<void> {
    const queue = this.config.events.outbox.deadLetterQueue;
    await channel.assertQueue(queue, { durable: true });
    await new Promise<void>((resolve, reject) =>
      channel.sendToQueue(
        queue,
        Buffer.from(JSON.stringify(row.payload)),
        {
          persistent: true,
          contentType: 'application/json',
          messageId: row.event_id,
          type: row.event_type,
          headers: { ...row.headers, 'x-original-routing-key': row.routing_key, 'x-dead-letter-reason': reason },
        },
        (err) => (err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve()),
      ),
    );
  }
}

/** Error text without connection details (the broker URL holds credentials). */
function describe(err: unknown): string {
  const e = err as { code?: string; message?: string };
  const text = e?.message ?? String(err);
  return (e?.code && !text.includes(e.code) ? `${e.code}: ${text}` : text).replace(/amqps?:\/\/[^\s]+/g, 'amqp://***');
}
