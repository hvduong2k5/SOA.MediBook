import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import amqp, { ConfirmChannel, ConsumeMessage, Options } from 'amqplib';
import { PatientLinkRepository } from './patient-link.repository';
import { parsePatientProfileCreatedEvent, PermanentEventError } from './patient-profile-created.event';
import { nextPatientProfileRetryStep, PATIENT_PROFILE_RETRY_STEPS } from './patient-profile-retry-policy';

const EXCHANGE = 'clinic.events';
const ROUTING_KEY = 'consumer.patient.profile.created.v1';
const QUEUE = 'q.identity.patient-profile-created';
const RETRY_RETURN_EXCHANGE = 'identity.retry.return';
const DEAD_LETTER_EXCHANGE = 'identity.dlx';
@Injectable()
export class PatientProfileEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PatientProfileEventsConsumer.name);
  private connection?: Awaited<ReturnType<typeof amqp.connect>>;
  private channel?: ConfirmChannel;
  private reconnectTimer?: NodeJS.Timeout;
  private stopping = false;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    private readonly links: PatientLinkRepository,
  ) {}

  onModuleInit(): void {
    if (this.config.get<string>('IDENTITY_RABBITMQ_ENABLED') === 'false') {
      this.logger.warn('Patient profile event consumer is disabled by configuration.');
      return;
    }
    if (!this.config.get<string>('IDENTITY_RABBITMQ_URL')) {
      this.logger.warn('Patient profile event consumer is disabled: IDENTITY_RABBITMQ_URL is not configured.');
      return;
    }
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
    if (!url || this.stopping) return;
    try {
      await this.channel?.close().catch(() => undefined);
      await this.connection?.close().catch(() => undefined);
      const connection = await amqp.connect(url);
      this.connection = connection;
      connection.on('error', () => this.scheduleReconnect());
      connection.on('close', () => this.scheduleReconnect());

      const channel = await connection.createConfirmChannel();
      this.channel = channel;
      channel.on('error', () => this.scheduleReconnect());
      channel.on('close', () => this.scheduleReconnect());
      const configuredPrefetch = Number(this.config.get<string>('IDENTITY_RABBITMQ_PREFETCH') ?? 1);
      await channel.prefetch(Number.isInteger(configuredPrefetch) && configuredPrefetch > 0 ? configuredPrefetch : 1);

      await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
      await channel.assertExchange(RETRY_RETURN_EXCHANGE, 'direct', { durable: true });
      await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });
      await channel.assertQueue(QUEUE, { durable: true });
      await channel.bindQueue(QUEUE, EXCHANGE, ROUTING_KEY);
      await channel.bindQueue(QUEUE, RETRY_RETURN_EXCHANGE, QUEUE);

      for (const retry of PATIENT_PROFILE_RETRY_STEPS) {
        const retryQueue = `${QUEUE}.retry.${retry.suffix}`;
        await channel.assertQueue(retryQueue, {
          durable: true,
          arguments: {
            'x-message-ttl': retry.ttl,
            'x-dead-letter-exchange': RETRY_RETURN_EXCHANGE,
            'x-dead-letter-routing-key': QUEUE,
          },
        });
      }

      const deadLetterQueue = `${QUEUE}.dlq`;
      await channel.assertQueue(deadLetterQueue, { durable: true });
      await channel.bindQueue(deadLetterQueue, DEAD_LETTER_EXCHANGE, QUEUE);
      await channel.consume(QUEUE, (message) => {
        if (message) {
          void this.consume(message).catch(() => {
            this.logger.error('Patient profile message handler stopped unexpectedly.');
          });
        }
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
      const raw = JSON.parse(message.content.toString('utf8')) as unknown;
      const event = parsePatientProfileCreatedEvent(raw);
      await this.links.link(event);
      channel.ack(message);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof PermanentEventError) {
        const code = error instanceof PermanentEventError ? error.reason : 'invalid_json';
        await this.deadLetter(channel, message, code, 'Patient profile event was rejected.');
        return;
      }

      const retry = nextPatientProfileRetryStep(QUEUE, message.properties.headers?.['x-death']);
      if (!retry) {
        await this.deadLetter(channel, message, 'retry_limit_exceeded', 'Patient profile event retry limit was reached.');
        return;
      }

      try {
        channel.sendToQueue(`${QUEUE}.retry.${retry.suffix}`, message.content, {
          persistent: true,
          contentType: message.properties.contentType ?? 'application/json',
          correlationId: message.properties.correlationId,
          messageId: message.properties.messageId,
          headers: {
            ...message.properties.headers,
            'x-identity-original-routing-key': ROUTING_KEY,
          },
        });
        await channel.waitForConfirms();
        channel.ack(message);
      } catch {
        this.logger.error('Temporary patient profile update failed and retry could not be scheduled; source message left unacknowledged.');
      }
    }
  }

  private async deadLetter(channel: ConfirmChannel, message: ConsumeMessage, code: string, errorMessage: string): Promise<void> {
    try {
      await this.publishConfirmed(channel, DEAD_LETTER_EXCHANGE, QUEUE, message.content, {
        persistent: true,
        contentType: message.properties.contentType ?? 'application/json',
        correlationId: message.properties.correlationId,
        messageId: message.properties.messageId,
        headers: {
          ...message.properties.headers,
          'x-identity-original-routing-key': ROUTING_KEY,
          error_code: code,
          error_message: errorMessage,
        },
      });
      this.logger.warn('Patient profile event rejected and routed to the dead-letter queue.');
      channel.ack(message);
    } catch {
      this.logger.error('Patient profile event could not be routed to the dead-letter queue.');
      channel.nack(message, false, true);
    }
  }

  private publishConfirmed(
    channel: ConfirmChannel,
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: Options.Publish,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      channel.publish(exchange, routingKey, content, options, (error) => error ? reject(error) : resolve());
    });
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, 5_000);
  }
}
