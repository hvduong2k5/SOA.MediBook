import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as amqp from 'amqplib';
import { APP_CONFIG, AppConfig } from '../config';
import { parseScheduleEvent, SCHEDULE_CHANGED } from './schedule-event';
import { ScheduleSyncService } from './schedule-sync.service';

/**
 * Consumes provider.doctor.schedule.changed.v1 from the durable queue q.scheduling.doctor-schedule-changed.
 * ACK only after the handling transaction committed. A poison message (invalid body) goes straight to the
 * dead-letter queue; a failure is retried through the retry queue (per-message TTL, dead-lettered back to the main
 * queue) once per retryDelaysMs entry, then dead-lettered. Redeliveries are absorbed by the inbox.
 */
@Injectable()
export class DoctorScheduleConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DoctorScheduleConsumer.name);
  private connection?: amqp.ChannelModel;
  private channel?: amqp.ConfirmChannel;
  private stopping = false;
  private reconnectTimer?: NodeJS.Timeout;
  private starting?: Promise<void>; // The start in progress, awaited on shutdown.

  constructor(
    private readonly sync: ScheduleSyncService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.events.scheduleConsumer.enabled) this.starting = this.startOrRetry();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    await this.starting; // never rejects; a start that sees `stopping` closes its own connection
    const connection = this.connection;
    this.connection = undefined;
    this.channel = undefined;
    await connection?.close().catch(() => undefined);
  }

  /** Connects, declares the queues and starts consuming; rejects when the broker cannot be reached. */
  async start(): Promise<void> {
    const c = this.config.events.scheduleConsumer;
    const connection = await amqp.connect(this.config.events.rabbitmqUrl, { timeout: this.config.events.connectTimeoutMs });
    if (this.stopping) {
      // The app shut down while connecting: do not keep the process alive.
      await connection.close().catch(() => undefined);
      return;
    }
    connection.on('error', (err: Error) => this.logger.warn(`schedule consumer connection error: ${err.message}`));
    connection.on('close', () => this.onClosed(connection));
    // Register the connection before declaring topology so shutdown can close it during setup.
    this.connection = connection;
    try {
      const channel = await connection.createConfirmChannel();
      channel.on('error', (err: Error) => this.logger.warn(`schedule consumer channel error: ${err.message}`));
      await channel.assertExchange(this.config.events.exchange, 'topic', { durable: true });
      await channel.assertQueue(c.queue, { durable: true });
      await channel.bindQueue(c.queue, this.config.events.exchange, SCHEDULE_CHANGED);
      await channel.assertQueue(c.retryQueue, { durable: true, deadLetterExchange: '', deadLetterRoutingKey: c.queue });
      await channel.assertQueue(c.deadLetterQueue, { durable: true });
      await channel.prefetch(c.prefetch);
      if (this.stopping) {
        await connection.close().catch(() => undefined);
        return;
      }
      this.channel = channel;
      await channel.consume(c.queue, (msg) => {
        if (msg) void this.onMessage(channel, msg);
      });
      this.logger.log(`consuming ${SCHEDULE_CHANGED} from ${c.queue}`);
    } catch (err) {
      if (this.connection === connection) {
        this.connection = undefined;
        this.channel = undefined;
      }
      await connection.close().catch(() => undefined);
      if (!this.stopping) throw err;
    }
  }

  private async startOrRetry(): Promise<void> {
    try {
      await this.start();
    } catch (err) {
      if (this.stopping) return; // Shutdown closed the connection mid-start: nothing to retry or report.
      this.logger.warn(`schedule consumer cannot connect (${(err as Error).message}); retrying`);
      this.scheduleReconnect();
    }
  }

  private onClosed(connection: amqp.ChannelModel): void {
    if (this.connection !== connection) return;
    this.connection = undefined;
    this.channel = undefined;
    if (!this.stopping) {
      this.logger.warn('schedule consumer lost the broker connection; reconnecting');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.starting = this.startOrRetry();
    }, this.config.events.reconnectDelayMs);
  }

  private async onMessage(channel: amqp.ConfirmChannel, msg: amqp.ConsumeMessage): Promise<void> {
    const c = this.config.events.scheduleConsumer;
    try {
      const parsed = parseScheduleEvent(msg.content);
      if (!parsed.ok) {
        this.logger.error(`poison schedule event dead-lettered: ${parsed.reason}`);
        await this.forward(channel, c.deadLetterQueue, msg, { 'x-dead-letter-reason': parsed.reason });
      } else {
        try {
          const r = await this.sync.handle(parsed.event);
          if (r.outcome === 'PROCESSED' && r.cancelled + r.generated > 0) {
            this.logger.log(
              `schedule ${parsed.event.data.scheduleId} ${parsed.event.data.changeType}: ${r.generated} slot(s) generated, ` +
                `${r.cancelled} cancelled, ${r.affectedAppointments} appointment(s) affected`,
            );
          }
        } catch (err) {
          await this.retryOrDeadLetter(channel, msg, err as Error);
        }
      }
      channel.ack(msg);
    } catch (err) {
      // Could not forward (channel gone): leave the message unacked; the broker redelivers it after reconnect.
      this.logger.error(`schedule event left for redelivery: ${(err as Error).message}`);
    }
  }

  private async retryOrDeadLetter(channel: amqp.ConfirmChannel, msg: amqp.ConsumeMessage, err: Error): Promise<void> {
    const c = this.config.events.scheduleConsumer;
    const retries = Number(msg.properties.headers?.['x-retry-count'] ?? 0);
    if (retries < c.retryDelaysMs.length) {
      this.logger.warn(`schedule event failed (retry ${retries + 1}/${c.retryDelaysMs.length}): ${err.message}`);
      await this.forward(channel, c.retryQueue, msg, { 'x-retry-count': retries + 1 }, String(c.retryDelaysMs[retries]));
    } else {
      this.logger.error(`schedule event dead-lettered after ${retries} retries: ${err.message}`);
      await this.forward(channel, c.deadLetterQueue, msg, { 'x-retry-count': retries, 'x-dead-letter-reason': err.message });
    }
  }

  /** Re-publishes the message to a queue (default exchange) and waits for the broker confirm. */
  private forward(
    channel: amqp.ConfirmChannel,
    queue: string,
    msg: amqp.ConsumeMessage,
    headers: Record<string, unknown>,
    expiration?: string,
  ): Promise<void> {
    return new Promise((resolve, reject) =>
      channel.sendToQueue(
        queue,
        msg.content,
        {
          persistent: true,
          contentType: msg.properties.contentType,
          messageId: msg.properties.messageId,
          correlationId: msg.properties.correlationId,
          type: msg.properties.type,
          expiration,
          headers: { ...msg.properties.headers, ...headers },
        },
        (err) => (err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve()),
      ),
    );
  }
}
