import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import amqp, { Channel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { DomainEvent } from '../reminder-events/domain-event';
import { RealtimeStreamRegistry } from './realtime-stream.registry';
import { projectDomainEvent, projectNotification, RealtimeNotification, RealtimeProjection } from './realtime-projection';

const REALTIME_EXCHANGE = 'clinic.realtime';
const REALTIME_EVENTS = new Set(['appointment.updated', 'queue.ticket.updated', 'queue.ticket.called', 'queue.board.updated', 'doctor.status.updated', 'medical-record.published', 'notification.created']);
const REALTIME_DATA_FIELDS: Record<string, Set<string>> = {
  'appointment.updated': new Set(['appointmentId', 'status', 'startsAt', 'doctorId', 'roomId']),
  'queue.ticket.updated': new Set(['queueTicketId', 'status', 'ticketNumber', 'doctorId', 'roomId', 'calledAt', 'updatedAt', 'position', 'estimatedWaitMinutes']),
  'queue.ticket.called': new Set(['queueTicketId', 'status', 'ticketNumber', 'doctorId', 'roomId', 'calledAt', 'updatedAt', 'position', 'estimatedWaitMinutes']),
  'queue.board.updated': new Set(['queueTicketId', 'status', 'ticketNumber', 'doctorId', 'roomId', 'calledAt', 'updatedAt', 'position', 'estimatedWaitMinutes']),
  'doctor.status.updated': new Set(['doctorId', 'branchId', 'status', 'updatedAt']),
  'medical-record.published': new Set(['encounterId', 'publishedAt', 'recordVersion']),
  'notification.created': new Set(['notificationId', 'notificationType', 'sourceEventId']),
};

@Injectable()
export class RealtimeBroker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeBroker.name);
  private connection?: Awaited<ReturnType<typeof amqp.connect>>;
  private publisher?: ConfirmChannel;
  private consumer?: Channel;
  private reconnectTimer?: NodeJS.Timeout;
  private stopping = false;

  constructor(@Inject(ConfigService) private readonly config: ConfigService,
    @Inject(RealtimeStreamRegistry) private readonly streams: RealtimeStreamRegistry) {}

  onModuleInit(): void {
    if (this.config.get<string>('REMINDER_RABBITMQ_ENABLED') === 'false') return;
    void this.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.publisher?.close().catch(() => undefined);
    await this.consumer?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }

  async publishDomainEvent(event: DomainEvent, notifications: RealtimeNotification[]): Promise<void> {
    const projections = projectDomainEvent(event).concat(notifications.map((notification) => projectNotification(event, notification)));
    if (!projections.length) return;
    const channel = this.publisher;
    if (!channel) throw new Error('realtime_broker_unavailable');
    for (const projection of projections) {
      const body = Buffer.from(JSON.stringify(projection));
      if (body.byteLength > this.maxEventBytes()) throw new Error('realtime_projection_too_large');
      channel.publish(REALTIME_EXCHANGE, '', body, {
        persistent: true, contentType: 'application/json', messageId: projection.eventId,
        correlationId: event.correlationId,
      });
    }
    await channel.waitForConfirms();
  }

  private async connect(): Promise<void> {
    const url = this.config.get<string>('REMINDER_RABBITMQ_URL');
    if (!url || this.stopping || this.config.get<string>('REMINDER_RABBITMQ_ENABLED') === 'false') return;
    try {
      await this.publisher?.close().catch(() => undefined);
      await this.consumer?.close().catch(() => undefined);
      await this.connection?.close().catch(() => undefined);
      this.connection = await amqp.connect(url);
      this.connection.on('error', () => this.scheduleReconnect());
      this.connection.on('close', () => this.scheduleReconnect());
      this.publisher = await this.connection.createConfirmChannel();
      this.consumer = await this.connection.createChannel();
      this.publisher.on('error', () => this.scheduleReconnect());
      this.publisher.on('close', () => this.scheduleReconnect());
      this.consumer.on('error', () => this.scheduleReconnect());
      this.consumer.on('close', () => this.scheduleReconnect());
      await this.publisher.assertExchange(REALTIME_EXCHANGE, 'fanout', { durable: true });
      const queue = await this.consumer.assertQueue(`q.reminder.realtime.${randomUUID()}`, {
        durable: false, exclusive: true, autoDelete: true,
      });
      await this.consumer.bindQueue(queue.queue, REALTIME_EXCHANGE, '');
      await this.consumer.consume(queue.queue, (message) => { if (message) this.consume(message); }, { noAck: true });
      this.logger.log('Realtime fan-out queue is ready for this instance.');
    } catch {
      this.logger.error('Realtime RabbitMQ topology failed; reconnect scheduled.');
      await this.publisher?.close().catch(() => undefined);
      await this.consumer?.close().catch(() => undefined);
      await this.connection?.close().catch(() => undefined);
      this.publisher = undefined;
      this.consumer = undefined;
      this.connection = undefined;
      this.scheduleReconnect();
    }
  }

  private consume(message: ConsumeMessage): void {
    try {
      if (message.content.byteLength > this.maxEventBytes()) throw new Error('projection_too_large');
      const projection = validateProjection(JSON.parse(message.content.toString('utf8')));
      this.streams.broadcast(projection);
    } catch {
      this.logger.warn('Discarded malformed realtime projection.');
    }
  }

  private maxEventBytes(): number {
    const parsed = Number(this.config.get<string>('REMINDER_SSE_MAX_EVENT_BYTES'));
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 16_384;
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, 5_000);
  }
}

function validateProjection(value: unknown): RealtimeProjection {
  if (!isRecord(value) || typeof value.eventId !== 'string' || !isUuid(value.eventId) ||
    typeof value.occurredAt !== 'string' || !Number.isFinite(Date.parse(value.occurredAt)) ||
    typeof value.name !== 'string' || !REALTIME_EVENTS.has(value.name) ||
    !isRecord(value.audience) || !isRecord(value.data)) throw new Error('invalid_projection');
  const audience = value.audience;
  if (Object.keys(audience).some((key) => !['userId', 'patientId', 'doctorId', 'branchId', 'global'].includes(key))) throw new Error('invalid_projection_audience');
  for (const key of ['userId', 'patientId', 'doctorId', 'branchId']) {
    if (audience[key] !== undefined && (typeof audience[key] !== 'string' || !isUuid(audience[key] as string))) throw new Error('invalid_projection_audience');
  }
  if (audience.global !== undefined && typeof audience.global !== 'boolean') throw new Error('invalid_projection_audience');
  const allowedFields = REALTIME_DATA_FIELDS[value.name];
  if (Object.keys(value.data).some((key) => !allowedFields.has(key))) throw new Error('invalid_projection_data_field');
  if (Object.values(value.data).some((item) => !['string', 'number', 'boolean'].includes(typeof item))) throw new Error('invalid_projection_data');
  return value as unknown as RealtimeProjection;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
