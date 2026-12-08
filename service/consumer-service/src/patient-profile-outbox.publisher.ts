import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as amqp from 'amqplib';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Pool } from 'pg';
import { CONSUMER_DB } from './tokens';

const EXCHANGE = 'clinic.events';
const ROUTING_KEY = 'consumer.patient.profile.created.v1';

interface OutboxRow {
  event_id: string;
  event_type: string;
  routing_key: string;
  payload: Record<string, unknown>;
  headers: Record<string, string>;
}

@Injectable()
export class PatientProfileOutboxPublisher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PatientProfileOutboxPublisher.name);
  private readonly workerId = `consumer-${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopping = false;
  private connection?: amqp.ChannelModel;
  private channel?: amqp.ConfirmChannel;
  private readonly returned = new Set<string>();

  constructor(@Inject(CONSUMER_DB) private readonly db: Pool) {}

  onModuleInit(): void {
    if (process.env.CONSUMER_OUTBOX_ENABLED !== 'true') return;
    this.timer = setInterval(() => void this.tick(), Number(process.env.CONSUMER_OUTBOX_POLL_MS ?? 1_000));
    this.timer.unref();
    void this.tick();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    const connection = this.connection;
    this.connection = undefined;
    this.channel = undefined;
    await connection?.close().catch(() => undefined);
  }

  private async tick(): Promise<void> {
    if (this.running || this.stopping) return;
    this.running = true;
    try {
      const rows = await this.claimBatch();
      for (const row of rows) {
        try {
          await this.publish(row);
          await this.markPublished(row.event_id);
        } catch (error) {
          await this.markFailed(row.event_id, error);
        }
      }
    } catch (error) {
      this.logger.warn(`profile outbox poll failed: ${safeError(error)}`);
    } finally {
      this.running = false;
    }
  }

  private async claimBatch(): Promise<OutboxRow[]> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<OutboxRow>(
        `WITH due AS (
           SELECT event_id FROM outbox_events
           WHERE published_at IS NULL AND available_at <= now()
             AND (locked_until IS NULL OR locked_until < now())
           ORDER BY available_at, created_at
           FOR UPDATE SKIP LOCKED LIMIT 20
         )
         UPDATE outbox_events AS event
         SET locked_by=$1, locked_until=now() + INTERVAL '30 seconds'
         FROM due WHERE event.event_id=due.event_id
         RETURNING event.event_id,event.event_type,event.routing_key,event.payload,event.headers`,
        [this.workerId],
      );
      await client.query('COMMIT');
      return result.rows;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async publish(row: OutboxRow): Promise<void> {
    const channel = await this.getChannel();
    await new Promise<void>((resolve, reject) => {
      channel.publish(EXCHANGE, row.routing_key, Buffer.from(JSON.stringify(row.payload)), {
        persistent: true,
        mandatory: true,
        contentType: 'application/json',
        messageId: row.event_id,
        correlationId: row.headers['x-correlation-id'],
        type: row.event_type,
        headers: row.headers,
      }, (error) => {
        if (error) return reject(error);
        if (this.returned.delete(row.event_id)) return reject(new Error(`unroutable event ${row.event_id}`));
        resolve();
      });
    });
  }

  private async getChannel(): Promise<amqp.ConfirmChannel> {
    if (this.channel) return this.channel;
    const url = process.env.CONSUMER_RABBITMQ_URL;
    if (!url) throw new Error('CONSUMER_RABBITMQ_URL is not configured');
    const connection = await amqp.connect(url);
    if (this.stopping) {
      await connection.close().catch(() => undefined);
      throw new Error('publisher is shutting down');
    }
    connection.on('error', (error: Error) => this.logger.warn(`profile outbox broker connection error: ${safeError(error)}`));
    connection.on('close', () => {
      if (this.connection === connection) {
        this.connection = undefined;
        this.channel = undefined;
      }
    });
    const channel = await connection.createConfirmChannel();
    channel.on('error', (error: Error) => this.logger.warn(`profile outbox broker channel error: ${safeError(error)}`));
    channel.on('return', (message) => {
      if (typeof message.properties.messageId === 'string') this.returned.add(message.properties.messageId);
    });
    channel.on('close', () => {
      if (this.channel === channel) this.channel = undefined;
    });
    await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
    this.connection = connection;
    this.channel = channel;
    return channel;
  }

  private async markPublished(eventId: string): Promise<void> {
    await this.db.query(
      `UPDATE outbox_events SET published_at=now(),publish_attempts=publish_attempts+1,
         locked_by=NULL,locked_until=NULL,last_error=NULL
       WHERE event_id=$1 AND locked_by=$2`, [eventId, this.workerId],
    );
  }

  private async markFailed(eventId: string, error: unknown): Promise<void> {
    await this.db.query(
      `UPDATE outbox_events SET publish_attempts=publish_attempts+1,locked_by=NULL,locked_until=NULL,
         available_at=now() + (LEAST(300, 5 * power(2, LEAST(publish_attempts, 6))) * INTERVAL '1 second'),
         last_error=$3
       WHERE event_id=$1 AND locked_by=$2`,
      [eventId, this.workerId, safeError(error)],
    ).catch(() => undefined);
  }
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/amqps?:\/\/[^\s]+/g, 'amqp://***').slice(0, 500);
}
