import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import amqp, { ConfirmChannel, ConsumeMessage, Options } from 'amqplib';
import { PatientLinkRepository } from './patient-link.repository';
import { parsePatientProfileCreatedEvent, PermanentEventError } from './patient-profile-created.event';
import {
  PATIENT_PROFILE_DEAD_LETTER_EXCHANGE,
  PATIENT_PROFILE_PROCESSING_QUEUES,
  PATIENT_PROFILE_QUEUE,
  PATIENT_PROFILE_RETRY_EXCHANGE,
  PATIENT_PROFILE_RETRY_RETURN_EXCHANGE,
  PATIENT_PROFILE_RETRY_STAGES,
} from './patient-profile-retry-policy';

const EXCHANGE = 'clinic.events';
const ROUTING_KEY = 'consumer.patient.profile.created.v1';
const QUEUE = PATIENT_PROFILE_QUEUE;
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
      await channel.assertExchange(PATIENT_PROFILE_RETRY_EXCHANGE, 'direct', { durable: true });
      await channel.assertExchange(PATIENT_PROFILE_RETRY_RETURN_EXCHANGE, 'direct', { durable: true });
      await channel.assertExchange(PATIENT_PROFILE_DEAD_LETTER_EXCHANGE, 'direct', { durable: true });

      for (const retry of PATIENT_PROFILE_RETRY_STAGES) {
        await channel.assertQueue(retry.delayQueue, {
          durable: true,
          arguments: {
            'x-message-ttl': retry.ttl,
            'x-dead-letter-exchange': PATIENT_PROFILE_RETRY_RETURN_EXCHANGE,
            'x-dead-letter-routing-key': retry.processingQueue,
          },
        });
        await channel.bindQueue(retry.delayQueue, PATIENT_PROFILE_RETRY_EXCHANGE, retry.delayQueue);
      }

      const deadLetterQueue = `${QUEUE}.dlq`;
      await channel.assertQueue(deadLetterQueue, { durable: true });
      await channel.bindQueue(deadLetterQueue, PATIENT_PROFILE_DEAD_LETTER_EXCHANGE, QUEUE);

      for (const processing of PATIENT_PROFILE_PROCESSING_QUEUES) {
        await channel.assertQueue(processing.queue, {
          durable: true,
          arguments: {
            'x-dead-letter-exchange': processing.deadLetterExchange,
            'x-dead-letter-routing-key': processing.deadLetterRoutingKey,
          },
        });
        if (processing.queue === QUEUE) {
          await channel.bindQueue(processing.queue, EXCHANGE, ROUTING_KEY);
        } else {
          await channel.bindQueue(processing.queue, PATIENT_PROFILE_RETRY_RETURN_EXCHANGE, processing.queue);
        }
        await channel.consume(processing.queue, (message) => {
          if (message) {
            void this.consume(message).catch(() => {
              this.logger.error('Patient profile message handler stopped unexpectedly.');
            });
          }
        }, { noAck: false });
      }
      this.logger.log(`Listening for ${ROUTING_KEY} on ${QUEUE}.`);
    } catch {
      this.logger.warn('RabbitMQ connection or topology setup failed; reconnect scheduled.');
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

      this.logger.warn('Temporary patient profile update failed; RabbitMQ will route it through the retry queues.');
      channel.nack(message, false, false);
    }
  }

  private async deadLetter(channel: ConfirmChannel, message: ConsumeMessage, code: string, errorMessage: string): Promise<void> {
    try {
      await this.publishConfirmed(channel, PATIENT_PROFILE_DEAD_LETTER_EXCHANGE, QUEUE, message.content, {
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
