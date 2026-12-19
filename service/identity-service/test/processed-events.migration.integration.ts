import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';

const databaseUrl = process.env.IDENTITY_DB_URL;

test('processed events migration creates the inbox table, enum, and primary key', { skip: !databaseUrl }, async () => {
  const client = new Client({ connectionString: databaseUrl });
  const schema = `identity_migration_${randomUUID().replaceAll('-', '')}`;
  await client.connect();

  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    const migration = await readFile(resolve(__dirname, '../migrations/004_processed_events.sql'), 'utf8');
    await client.query(migration);

    const columns = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema=$1 AND table_name='processed_events' ORDER BY ordinal_position`,
      [schema],
    );
    assert.deepEqual(columns.rows.map((row) => row.column_name), [
      'consumer_name', 'event_id', 'event_type', 'processed_at', 'status', 'error_message',
    ]);

    const statusType = await client.query<{ typtype: string }>(
      `SELECT t.typtype FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
       WHERE n.nspname=$1 AND t.typname='processed_event_status'`,
      [schema],
    );
    assert.equal(statusType.rows[0]?.typtype, 'e');

    const primaryKey = await client.query<{ constraint_name: string }>(
      `SELECT constraint_name FROM information_schema.table_constraints
       WHERE table_schema=$1 AND table_name='processed_events' AND constraint_type='PRIMARY KEY'`,
      [schema],
    );
    assert.equal(primaryKey.rows[0]?.constraint_name, 'pk_processed_events');
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    await client.query('SET search_path TO public').catch(() => undefined);
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await client.end();
  }
});
