import { Injectable, Logger } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { Pool } from "pg";
import type { PoolClient, QueryResultRow } from "pg";
import { ProviderConfig } from "../provider-config.js";

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  private readonly pool: Pool;

  constructor(config: ProviderConfig) {
    this.pool = new Pool({
      ...config.database,
      connectionTimeoutMillis: 2000,
      statement_timeout: 1500,
      query_timeout: 2000,
    });

    const logger = new Logger(DatabaseService.name);
    this.pool.on("error", () =>
      logger.warn("Idle PostgreSQL connection failed"),
    );
  }

  async checkReadiness(): Promise<void> {
    await this.pool.query(
      "SELECT schedule_version FROM public.doctor_schedules LIMIT 0",
    );
    await this.pool.query("SELECT 1 FROM public.idempotency_records LIMIT 0");
    await this.pool.query(`SELECT c.credential_version,d.storage_version_id,v.verification_id
      FROM public.credentials c CROSS JOIN public.credential_documents d
      CROSS JOIN public.credential_verifications v LIMIT 0`);
    await this.pool.query(`SELECT b.medical_service_id, p.branch_id, e.publish_failures, e.dead_lettered_at
      FROM public.medical_service_branches b
      CROSS JOIN public.service_prices p
      CROSS JOIN public.outbox_events e LIMIT 0`);
    const periods = await this.pool.query(`SELECT count(*)::int AS count
      FROM pg_constraint WHERE contype='x' AND (
        (conrelid='public.doctor_assignments'::regclass AND conname='ex_doctor_assignments_effective_period') OR
        (conrelid='public.service_prices'::regclass AND conname='ex_service_prices_effective_period')
      )`);
    if (periods.rows[0].count !== 2)
      throw new Error("Provider effective-period constraints are missing");
  }

  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    values: unknown[] = [],
  ) {
    return this.pool.query<T>(sql, values);
  }

  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize resource mutations, leave decisions and parent-resource checks.
      // This keeps cross-table invariants atomic for the v1 workload.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('provider-write'))",
      );
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
