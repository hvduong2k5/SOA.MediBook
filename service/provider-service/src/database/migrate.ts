import "reflect-metadata";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { ProviderConfig } from "../provider-config.js";

export async function migrate(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('provider-migrations'))",
    );
    const schema = await client.query(
      "SELECT to_regclass('public.doctors') AS existing",
    );
    if (!schema.rows[0].existing) {
      const bootstrap = await readFile(
        new URL("../../provider_resource.sql", import.meta.url),
        "utf8",
      );
      // The standalone script owns its transaction when run by psql.
      await client.query(bootstrap.replace(/^BEGIN;\r?$/m, "").replace(/COMMIT;\s*$/, ""));
    }
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const directory = new URL("../../migrations/", import.meta.url);
    for (const name of (await readdir(directory))
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      const sql = await readFile(new URL(name, directory), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const applied = await client.query(
        "SELECT checksum FROM schema_migrations WHERE version=$1",
        [name],
      );
      if (applied.rowCount) {
        if (applied.rows[0].checksum !== checksum)
          throw new Error("Applied migration checksum differs: " + name);
        continue;
      }
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)",
        [name, checksum],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = new Pool(new ProviderConfig().database);
  try {
    await migrate(pool);
    console.log("Provider migrations applied");
  } finally {
    await pool.end();
  }
}
