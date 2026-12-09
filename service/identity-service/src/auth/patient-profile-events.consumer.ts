import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import amqp, { ConsumeMessage, ConfirmChannel } from 'amqplib';
import type { Pool } from 'pg';
import { IDENTITY_DB } from './auth.types';

const EXCHANGE = 'clinic.events';
const ROUTING_KEY = 'consumer.patient.profile.created.v1';
const QUEUE = 'q.identity.patient-profile-created';

interface PatientProfileCreatedEvent {
  eventId: string;
  eventType: typeof ROUTING_KEY;
  eventVersion: 1;
  occurredAt: string;
  producer: 'CONSUMER_SERVICE';
  correlationId: string;
  aggregateId: string;
  data: { patientId: string; userId: string };
}

@Injectable()
export class PatientProfileEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PatientProfileEventsConsumer.name);
  private connection?: Awaited<ReturnType<typeof amqp.connect>>;
  private channel?: ConfirmChannel;
  private reconnectTimer?: NodeJS.Timeout;
  private stopping = false;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(IDENTITY_DB) private readonly db: Pool,
  ) {}

  onModuleInit(): void {
    if (this.config.get<string>('IDENTITY_RABBITMQ_ENABLED') === 'false') return;
    void this.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.channel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    const url = this.config.get<string>('IDENTITY_RABBITMQ_URL');
    if (!url) {
      this.logger.warn('Patient profile event consumer disabled: IDENTITY_RABBITMQ_URL is not configured.');
      return;
    }
    try {
      await this.channel?.close().catch(() => undefined);
      await this.connection?.close().catch(() => undefined);
      this.connection = await amqp.connect(url);
      this.connection.on('error', () => this.scheduleReconnect());
      this.connection.on('close', () => this.scheduleReconnect());
      this.channel = await this.connection.createConfirmChannel();
      this.channel.on('error', () => this.scheduleReconnect());
      this.channel.on('close', () => this.scheduleReconnect());
      this.channel.prefetch(10);
      await this.channel.assertExchange(EXCHANGE, 'topic', { durable: true });
      await this.channel.assertExchange('identity.dlx', 'direct', { durable: true });
      await this.channel.assertQueue(QUEUE, {
        durable: true,
        arguments: { 'x-dead-letter-exchange': 'identity.dlx', 'x-dead-letter-routing-key': QUEUE },
      });
      await this.channel.assertQueue(`${QUEUE}.dlq`, { durable: true });
      await this.channel.bindQueue(`${QUEUE}.dlq`, 'identity.dlx', QUEUE);
      await this.channel.bindQueue(QUEUE, EXCHANGE, ROUTING_KEY);
      await this.channel.consume(QUEUE, (message) => {
        if (message) void this.consume(message);
      }, { noAck: false });
      this.logger.log(`Listening for ${ROUTING_KEY} on ${QUEUE}.`);
    } catch {
      this.logger.error('RabbitMQ connection or topology setup failed; reconnect scheduled.');
      await this.channel?.close().catch(() => undefined);
      await this.connection?.close().catch(() => undefined);
      this.channel = undefined;
      this.connection = undefined;
      this.scheduleReconnect();
    }
  }

  private async consume(message: ConsumeMessage): Promise<void> {
    const channel = this.channel;
    if (!channel) return;
    try {
      const event = validateEvent(JSON.parse(message.content.toString('utf8')));
      const inserted = await this.db.query(
        `INSERT INTO user_patient_profiles(user_id, patient_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING
         RETURNING user_id`, [event.data.userId, event.data.patientId],
      );
      if (!inserted.rowCount) {
        const existing = await this.db.query<{ patient_id: string }>(
          'SELECT patient_id FROM user_patient_profiles WHERE user_id=$1', [event.data.userId],
        );
        if (existing.rows[0]?.patient_id !== event.data.patientId) {
          throw new PermanentEventError('patient_profile_mapping_conflict');
        }
      }
      channel.ack(message);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof PermanentEventError) {
        this.logger.warn('Rejected invalid patient profile event; routing to dead-letter queue.');
        channel.nack(message, false, false);
        return;
      }
      this.logger.error('Patient profile mapping update failed; event will be retried.');
      channel.nack(message, false, true);
    }
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, 5_000);
  }
}

function validateEvent(value: unknown): PatientProfileCreatedEvent {
  if (!isRecord(value) || !isUuid(value.eventId) || value.eventType !== ROUTING_KEY || value.eventVersion !== 1 ||
    typeof value.occurredAt !== 'string' || !Number.isFinite(Date.parse(value.occurredAt)) ||
    value.producer !== 'CONSUMER_SERVICE' || typeof value.correlationId !== 'string' || !value.correlationId.trim() ||
    !isUuid(value.aggregateId) || !isRecord(value.data) ||
    !isUuid(value.data.userId) || !isUuid(value.data.patientId)) {
    throw new PermanentEventError('invalid_patient_profile_event');
  }
  return value as unknown as PatientProfileCreatedEvent;
}

class PermanentEventError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
