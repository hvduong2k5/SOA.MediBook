import 'reflect-metadata';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { ProviderConfig } from '../provider-config.js';

const reversible = new Set(['005_outbox_dead_letter.sql', '006_directory_branch_scope.sql', '007_professional_credential_workflow.sql']);

/** Use only with stopped API/workers and a verified backup; never discard workflow data. */
export async function rollback(pool: Pool, target: string): Promise<void> {
  if (!/^(004|005|006)$/.test(target)) throw new Error('Supported rollback targets: 004, 005, 006');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('provider-migrations'))");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('provider-write'))");
    const applied = await client.query<{version:string;checksum:string}>('SELECT version,checksum FROM schema_migrations ORDER BY version DESC');
    if (!applied.rows.some((row) => row.version.startsWith(target + '_'))) throw new Error('Target migration is not applied');
    for (const row of applied.rows.filter((row) => Number(row.version.slice(0, 3)) > Number(target))) {
      if (!reversible.has(row.version)) throw new Error('Migration is not safely reversible: ' + row.version);
      const forward = await readFile(new URL('../../migrations/' + row.version, import.meta.url), 'utf8');
      if (createHash('sha256').update(forward).digest('hex') !== row.checksum) throw new Error('Migration checksum differs: ' + row.version);
      await client.query(await readFile(new URL('../../rollback/' + row.version, import.meta.url), 'utf8'));
      await client.query('DELETE FROM schema_migrations WHERE version=$1', [row.version]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = new Pool(new ProviderConfig().database);
  try {
    await rollback(pool, process.argv[2] ?? '');
    console.log('Provider rollback completed; deploy the matching application before reopening traffic');
  } finally { await pool.end(); }
}
