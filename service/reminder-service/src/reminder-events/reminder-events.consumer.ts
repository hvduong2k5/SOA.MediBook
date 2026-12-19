import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import amqp, { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { DomainEvent, REMINDER_EVENT_QUEUES, validateDomainEvent } from './domain-event';
import { ReminderEventHandler } from './reminder-event.handler';
import { RealtimeBroker } from '../realtime/realtime-broker';

const EVENT_EXCHANGE = 'clinic.events';
const RETURN_EXCHANGE = 'reminder.retry.return';
const DLX_EXCHANGE = 'reminder.dlx';
const RETRY_STEPS = [
  { suffix: '5s', ttl: 5_000 },
  { suffix: '30s', ttl: 30_000 },
  { suffix: '5m', ttl: 300_000 },
] as const;

@Injectable()
export class ReminderEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReminderEventsConsumer.name);
  private channel?: ConfirmChannel;
  private connection?: Awaited<ReturnType<typeof amqp.connect>>;
  private reconnectTimer?: NodeJS.Timeout;
  private stopping = false;

  constructor(@Inject(ConfigService) private readonly config: ConfigService,
    @Inject(ReminderEventHandler) private readonly handler: ReminderEventHandler,
    @Inject(RealtimeBroker) private readonly realtime: RealtimeBroker) {}

  onModuleInit(): void {
    if (this.config.get<string>('REMINDER_RABBITMQ_ENABLED') === 'false') return;
    void this.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.channel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    const url = this.config.get<string>('REMINDER_RABBITMQ_URL');
    if (!url) {
      this.logger.warn('RabbitMQ consumer disabled: REMINDER_RABBITMQ_URL is not configured.');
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
      this.channel.prefetch(Number(this.config.get<string>('REMINDER_RABBITMQ_PREFETCH') ?? 1));
      await this.channel.assertExchange(EVENT_EXCHANGE, 'topic', { durable: true });
      await this.channel.assertExchange(RETURN_EXCHANGE, 'direct', { durable: true });
      await this.channel.assertExchange(DLX_EXCHANGE, 'direct', { durable: true });

      for (const [routingKey, queues] of Object.entries(REMINDER_EVENT_QUEUES)) {
        for (const queue of queues) await this.setupQueue(queue, routingKey);
      }
      this.logger.log(`RabbitMQ consumer started for ${Object.keys(REMINDER_EVENT_QUEUES).length} event routing keys.`);
    } catch {
      this.logger.error('RabbitMQ connection or topology setup failed; reconnect scheduled.');
      await this.channel?.close().catch(() => undefined);
      await this.connection?.close().catch(() => undefined);
      this.channel = undefined;
      this.connection = undefined;
      this.scheduleReconnect();
    }
  }

  private async setupQueue(queue: string, routingKey: string): Promise<void> {
    const channel = this.channel;
    if (!channel) return;
    await channel.assertQueue(queue, { durable: true });
    await channel.bindQueue(queue, EVENT_EXCHANGE, routingKey);
    await channel.bindQueue(queue, RETURN_EXCHANGE, queue);
    const deadQueue = `${queue}.dlq`;
    await channel.assertQueue(deadQueue, { durable: true });
    await channel.bindQueue(deadQueue, DLX_EXCHANGE, queue);
    for (const step of RETRY_STEPS) {
      const retryQueue = `${queue}.retry.${step.suffix}`;
      await channel.assertQueue(retryQueue, {
        durable: true,
        arguments: {
          'x-message-ttl': step.ttl,
          'x-dead-letter-exchange': RETURN_EXCHANGE,
          'x-dead-letter-routing-key': queue,
        },
      });
    }
    await channel.consume(queue, (message) => { if (message) void this.consume(queue, routingKey, message); }, { noAck: false });
  }

  private async consume(queue: string, routingKey: string, message: ConsumeMessage): Promise<void> {
    const channel = this.channel;
    if (!channel) return;
    let event: DomainEvent;
    try {
      const parsed: unknown = JSON.parse(message.content.toString('utf8'));
      event = validateDomainEvent(routingKey, parsed, message.properties.headers);
    } catch {
      this.logger.warn(`Rejected invalid event from ${routingKey}; routing to dead-letter queue.`);
      await this.deadLetter(queue, routingKey, message);
      return;
    }

    try {
      const result = await this.handler.handle(event);
      await this.realtime.publishDomainEvent(event, result.notifications);
      channel.ack(message);
      if (result.outcome === 'duplicate') this.logger.debug(`Duplicate event acknowledged: ${event.eventId}`);
    } catch {
      this.logger.error(`Event processing failed for ${routingKey}; payload omitted from logs.`);
      await this.retryOrDeadLetter(queue, routingKey, message);
    }
  }

  private async retryOrDeadLetter(queue: string, routingKey: string, message: ConsumeMessage): Promise<void> {
    const channel = this.channel;
    if (!channel) return;
    const deaths = (message.properties.headers?.['x-death'] ?? []) as Array<{ queue?: string; count?: number }>;
    const countFor = (suffix: string) => Number(deaths.find((item) => item.queue === `${queue}.retry.${suffix}`)?.count ?? 0);
    const next = countFor('5s') === 0 ? RETRY_STEPS[0] : countFor('30s') === 0 ? RETRY_STEPS[1] : countFor('5m') === 0 ? RETRY_STEPS[2] : undefined;
    const target = next ? `${queue}.retry.${next.suffix}` : undefined;
    try {
      if (target) {
        channel.sendToQueue(target, message.content, {
          persistent: true,
          contentType: message.properties.contentType ?? 'application/json',
          messageId: message.properties.messageId,
          correlationId: message.properties.correlationId,
          headers: { ...message.properties.headers, 'x-reminder-original-routing-key': routingKey },
        });
      } else {
        channel.publish(DLX_EXCHANGE, queue, message.content, {
          persistent: true,
          contentType: message.properties.contentType ?? 'application/json',
          messageId: message.properties.messageId,
          correlationId: message.properties.correlationId,
          headers: { ...message.properties.headers, 'x-reminder-original-routing-key': routingKey },
        });
      }
      await channel.waitForConfirms();
      channel.ack(message);
      if (!target) this.logger.error(`Event exhausted 3 retries and entered ${queue}.dlq (${routingKey}).`);
    } catch {
      // Keep the source message unacknowledged; RabbitMQ will redeliver it after channel recovery.
      this.logger.error(`Could not persist retry/dead-letter for ${routingKey}; source message left unacknowledged.`);
    }
  }

  private async deadLetter(queue: string, routingKey: string, message: ConsumeMessage): Promise<void> {
    const channel = this.channel;
    if (!channel) return;
    try {
      channel.publish(DLX_EXCHANGE, queue, message.content, {
        persistent: true,
        contentType: message.properties.contentType ?? 'application/json',
        headers: { 'x-reminder-original-routing-key': routingKey, 'x-reminder-rejection': 'invalid_contract' },
      });
      await channel.waitForConfirms();
      channel.ack(message);
    } catch {
      this.logger.error(`Could not dead-letter invalid event from ${routingKey}; source message left unacknowledged.`);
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
