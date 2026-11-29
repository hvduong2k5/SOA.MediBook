import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import amqp from "amqplib";
import type { ChannelModel, ConfirmChannel } from "amqplib";
import { Pool } from "pg";
import { ProviderConfig } from "../provider-config.js";

export class OutboxPublisher {
  private readonly owner = randomUUID();
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;
  private stopped = false;

  constructor(
    private readonly pool: Pool,
    private readonly url: string,
  ) {}

  private async connect(): Promise<ConfirmChannel> {
    if (this.channel) return this.channel;
    const connection = await amqp.connect(this.url, { timeout: 2000 });
    connection.on("error", () => {});
    connection.on("close", () => {
      this.channel = undefined;
      this.connection = undefined;
    });
    this.connection = connection;
    const channel = await connection.createConfirmChannel();
    channel.on("error", () => {});
    channel.on("close", () => {
      this.channel = undefined;
    });
    await channel.assertExchange("clinic.events", "topic", { durable: true });
    this.channel = channel;
    return channel;
  }

  async tick(): Promise<number> {
    const claimed = await this.pool.query(
      `WITH ready AS (
      SELECT event_id FROM outbox_events WHERE published_at IS NULL AND available_at<=now()
      AND (locked_until IS NULL OR locked_until<=now()) ORDER BY created_at,event_id
      FOR UPDATE SKIP LOCKED LIMIT 1)
      UPDATE outbox_events e SET locked_by=$1,locked_until=now()+INTERVAL '30 seconds',
      publish_attempts=publish_attempts+1 FROM ready WHERE e.event_id=ready.event_id RETURNING e.*`,
      [this.owner],
    );
    for (const row of claimed.rows) {
      try {
        const channel = await this.connect();
        await new Promise<void>((resolve, reject) => {
          let returned = false;
          const onReturn = (message: amqp.Message) => {
            if (message.properties.messageId === row.event_id) returned = true;
          };
          channel.on("return", onReturn);
          const timer = setTimeout(() => {
            channel.off("return", onReturn);
            reject(new Error("Confirm timed out"));
          }, 5000);
          channel.publish(
            "clinic.events",
            row.routing_key,
            Buffer.from(JSON.stringify(row.payload)),
            {
              persistent: true,
              mandatory: true,
              messageId: row.event_id,
              contentType: "application/json",
              headers: {
                "x-event-id": row.event_id,
                "x-correlation-id": row.payload.correlationId,
              },
            },
            (error) => {
              clearTimeout(timer);
              channel.off("return", onReturn);
              if (error || returned)
                reject(new Error("Publish unconfirmed or unroutable"));
              else resolve();
            },
          );
        });
        await this.pool.query(
          `UPDATE outbox_events SET published_at=now(),locked_by=NULL,locked_until=NULL,last_error=NULL
          WHERE event_id=$1 AND locked_by=$2`,
          [row.event_id, this.owner],
        );
      } catch {
        await this.pool.query(
          `UPDATE outbox_events SET locked_by=NULL,locked_until=NULL,last_error='Publish failed',
          available_at=now()+make_interval(secs => $3)
          WHERE event_id=$1 AND locked_by=$2`,
          [
            row.event_id,
            this.owner,
            Math.min(60, 2 ** Math.min(row.publish_attempts - 1, 6)),
          ],
        );
        await this.connection?.close().catch(() => {});
        this.channel = undefined;
        this.connection = undefined;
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
            "SELECT count(*)::int AS count FROM outbox_events WHERE published_at IS NULL AND created_at<now()-INTERVAL '5 minutes'",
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
    await this.connection?.close().catch(() => {});
  }

  stop() {
    this.stopped = true;
  }

  async close() {
    this.stop();
    await this.connection?.close().catch(() => {});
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
