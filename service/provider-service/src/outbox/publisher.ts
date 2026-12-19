import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import amqp from "amqplib";
import type { ChannelModel, ConfirmChannel } from "amqplib";
import { Pool } from "pg";
import { CREDENTIAL_VERIFIED } from "../credentials/credential-event.js";
import { ProviderConfig } from "../provider-config.js";

const retryDelays = [5, 30, 300];
const deadLetterQueue = "dlq.provider.outbox";
const credentialQueue = "q.provider.credential-verified";

// Retry cadence by failures before this attempt: 0->clinic/5s, 1->clinic/30s,
// 2->clinic/300s, 3->clinic/0s (last retry; next tick dead-letters), >=4->DLQ/30s.
export function nextPublishState(failuresBeforeAttempt: number): {
  deadLetter: boolean;
  retryInSeconds: number;
} {
  const deadLetter = failuresBeforeAttempt > retryDelays.length;
  return {
    deadLetter,
    retryInSeconds: deadLetter ? 30 : (retryDelays[failuresBeforeAttempt] ?? 0),
  };
}

interface OutboxEvent {
  event_id: string;
  routing_key: string;
  payload: { correlationId: string };
  publish_failures: number;
}

export class OutboxPublisher {
  private readonly owner = randomUUID();
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;
  private stopped = false;

  constructor(
    private readonly pool: Pool,
    private readonly url: string,
  ) {
    // A database restart/failover terminates idle clients and pg emits 'error' on the pool; without a
    // listener that event exits the worker and the outbox stops publishing for good. The pool already
    // drops the broken client, so log it and let the next tick reconnect.
    pool.on("error", (error) =>
      console.error(
        JSON.stringify({
          code: "OUTBOX_DATABASE_CONNECTION_LOST",
          message: error.message,
        }),
      ),
    );
  }

  private async connect(): Promise<ConfirmChannel> {
    if (this.channel) return this.channel;
    const connection = await amqp.connect(this.url, { timeout: 2000 });
    connection.on("error", () => {});
    connection.on("close", () => {
      if (this.connection === connection) {
        this.channel = undefined;
        this.connection = undefined;
      }
    });
    this.connection = connection;
    const channel = await connection.createConfirmChannel();
    channel.on("error", () => {});
    channel.on("close", () => {
      if (this.channel === channel) this.channel = undefined;
    });
    await channel.assertExchange("clinic.events", "topic", { durable: true });
    this.channel = channel;
    return channel;
  }

  private async publish(row: OutboxEvent, deadLetter: boolean): Promise<void> {
    const channel = await this.connect();
    if (deadLetter) {
      await channel.assertQueue(deadLetterQueue, { durable: true });
    } else if (row.routing_key === CREDENTIAL_VERIFIED) {
      // ADR 0002 leaves v1 without a consumer. Retain these events until one is available.
      await channel.assertQueue(credentialQueue, { durable: true });
      await channel.bindQueue(credentialQueue, "clinic.events", CREDENTIAL_VERIFIED);
    }

    await new Promise<void>((resolve, reject) => {
      const onReturn = (message: amqp.Message) => {
        if (message.properties.messageId === row.event_id) {
          finish(new Error("Publish unroutable"));
        }
      };
      const timer = setTimeout(() => finish(new Error("Confirm timed out")), 5000);
      const finish = (error?: Error | null) => {
        clearTimeout(timer);
        channel.off("return", onReturn);
        if (error) reject(error);
        else resolve();
      };
      channel.on("return", onReturn);
      try {
        channel.publish(
          deadLetter ? "" : "clinic.events",
          deadLetter ? deadLetterQueue : row.routing_key,
          Buffer.from(JSON.stringify(row.payload)),
          {
            persistent: true,
            mandatory: true,
            messageId: row.event_id,
            contentType: "application/json",
            headers: {
              "x-event-id": row.event_id,
              "x-correlation-id": row.payload.correlationId,
              ...(deadLetter && { "x-original-routing-key": row.routing_key }),
            },
          },
          finish,
        );
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Publish failed"));
      }
    });
  }

  async tick(): Promise<number> {
    const claimed = await this.pool.query<OutboxEvent>(
      `WITH ready AS (
      SELECT event_id FROM outbox_events WHERE published_at IS NULL AND dead_lettered_at IS NULL
      AND available_at<=now()
      AND (locked_until IS NULL OR locked_until<=now()) ORDER BY created_at,event_id
      FOR UPDATE SKIP LOCKED LIMIT 10)
      UPDATE outbox_events e SET locked_by=$1,locked_until=now()+INTERVAL '30 seconds',
      publish_attempts=publish_attempts+1 FROM ready WHERE e.event_id=ready.event_id
      RETURNING e.event_id,e.routing_key,e.payload,e.publish_failures`,
      [this.owner],
    );
    for (const row of claimed.rows) {
      const decision = nextPublishState(row.publish_failures);
      const deadLetter = decision.deadLetter;
      const event = {
        eventId: row.event_id,
        correlationId: row.payload.correlationId,
        routingKey: row.routing_key,
      };
      try {
        await this.publish(row, deadLetter);
      } catch {
        const code = deadLetter ? "OUTBOX_DEAD_LETTER_FAILED" : "OUTBOX_PUBLISH_FAILED";
        const retryIn = decision.retryInSeconds;
        console.warn(JSON.stringify({ code, ...event, retryIn }));
        await this.disconnect();
        await this.pool.query(
          `UPDATE outbox_events SET locked_by=NULL,locked_until=NULL,last_error=$3,
          publish_failures=publish_failures+$4,available_at=now()+make_interval(secs => $5)
          WHERE event_id=$1 AND locked_by=$2`,
          [row.event_id, this.owner, code, 1, retryIn],
        );
        continue;
      }
      // If the database fails after the confirm, the lease will expire and the same message can be sent again.
      const delivered = await this.pool.query(
        `UPDATE outbox_events SET
        published_at=CASE WHEN NOT $3 THEN now() END,
        dead_lettered_at=CASE WHEN $3 THEN now() END,
        locked_by=NULL,locked_until=NULL,last_error=CASE WHEN $3 THEN 'OUTBOX_RETRIES_EXHAUSTED' END
        WHERE event_id=$1 AND locked_by=$2`,
        [row.event_id, this.owner, deadLetter],
      );
      if (deadLetter && delivered.rowCount) {
        console.warn(JSON.stringify({ code: "OUTBOX_DEAD_LETTERED", ...event }));
      }
    }
    return claimed.rowCount ?? 0;
  }

  async run() {
    let lastWarning = 0;
    while (!this.stopped) {
      try {
        if (!(await this.tick())) await delay(1000);
        if (Date.now() - lastWarning > 60000) {
          const delayed = await this.pool.query(
            `SELECT count(*)::int AS count FROM outbox_events WHERE published_at IS NULL
            AND dead_lettered_at IS NULL AND created_at<now()-INTERVAL '5 minutes'`,
          );
          if (delayed.rows[0].count)
            console.warn(
              JSON.stringify({
                code: "OUTBOX_DELAYED",
                count: delayed.rows[0].count,
              }),
            );
          lastWarning = Date.now();
        }
      } catch {
        console.error(JSON.stringify({ code: "OUTBOX_DATABASE_UNAVAILABLE" }));
        await delay(1000);
      }
    }
    await this.disconnect();
  }

  stop() {
    this.stopped = true;
  }

  async close() {
    this.stop();
    await this.disconnect();
  }

  private async disconnect() {
    const connection = this.connection;
    this.channel = undefined;
    this.connection = undefined;
    await connection?.close().catch(() => {});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.PROVIDER_RABBITMQ_URL)
    throw new Error("PROVIDER_RABBITMQ_URL is required");
  const pool = new Pool(new ProviderConfig().database);
  const worker = new OutboxPublisher(pool, process.env.PROVIDER_RABBITMQ_URL);
  process.on("SIGINT", () => worker.stop());
  process.on("SIGTERM", () => worker.stop());
  try {
    await worker.run();
  } finally {
    await pool.end();
  }
}
