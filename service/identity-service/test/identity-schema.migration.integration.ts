import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';

const databaseUrl = process.env.IDENTITY_DB_URL;

test('identity schema migration is repeatable, migrates refresh tokens, and enforces scope/idempotency constraints', { skip: !databaseUrl }, async () => {
  const client = new Client({ connectionString: databaseUrl });
  const schema = `identity_schema_${randomUUID().replaceAll('-', '')}`;
  await client.connect();

  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}", public`);
    const bootstrap = await readFile(resolve(__dirname, '../identity_access.sql'), 'utf8');
    await client.query(bootstrap);

    const userId = randomUUID();
    const sessionId = randomUUID();
    await client.query('INSERT INTO users(user_id, username, email, password_hash, status) VALUES ($1, $2, $3, $4, $5)',
      [userId, `schema-${userId}`, `${userId}@example.test`, 'hash-not-a-credential', 'ACTIVE']);
    await client.query('DROP TABLE user_sessions, user_role_scopes, identity_audit_logs, idempotency_records');
    await client.query(`CREATE TABLE refresh_tokens (
      token_id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(user_id), token_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    await client.query('INSERT INTO refresh_tokens(token_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval \'1 day\')',
      [sessionId, userId, `legacy-hash-${sessionId}`]);

    const migration = await readFile(resolve(__dirname, '../migrations/001_complete_identity_schema.sql'), 'utf8');
    await client.query(migration);
    await client.query(migration);
    const assignedScopeMigration = await readFile(resolve(__dirname, '../migrations/002_assigned_scope_ids.sql'), 'utf8');
    await client.query(assignedScopeMigration);
    await client.query(assignedScopeMigration);

    const migrated = await client.query<{ session_id: string; user_id: string; refresh_token_hash: string }>(
      'SELECT session_id, user_id, refresh_token_hash FROM user_sessions WHERE session_id=$1', [sessionId]);
    assert.deepEqual(migrated.rows[0], { session_id: sessionId, user_id: userId, refresh_token_hash: `legacy-hash-${sessionId}` });
    const oldTable = await client.query<{ relation: string | null }>("SELECT to_regclass('refresh_tokens')::text AS relation");
    assert.equal(oldTable.rows[0].relation, null);

    const seed = await readFile(resolve(__dirname, '../seeds/identity_roles_permissions.sql'), 'utf8');
    await client.query(seed);
    const firstRoleCount = await client.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM roles');
    const firstPermissionCount = await client.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM permissions');
    await client.query(seed);
    const secondRoleCount = await client.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM roles');
    const secondPermissionCount = await client.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM permissions');
    assert.equal(secondRoleCount.rows[0].count, firstRoleCount.rows[0].count);
    assert.equal(secondPermissionCount.rows[0].count, firstPermissionCount.rows[0].count);

    const patientRole = await client.query<{ role_id: string }>("SELECT role_id FROM roles WHERE role_code='PATIENT'");
    await client.query('INSERT INTO user_roles(user_id, role_id, granted_by) VALUES ($1, $2, $1)', [userId, patientRole.rows[0].role_id]);
    await assert.rejects(
      client.query(`INSERT INTO user_role_scopes(user_id, role_id, scope_type, scope_id, granted_by)
        VALUES ($1, $2, 'BRANCH', NULL, $1)`, [userId, patientRole.rows[0].role_id]),
      (error: unknown) => (error as { code?: string }).code === '23514',
      'a branch scope without a real branch ID must be rejected',
    );
    await client.query(`INSERT INTO user_role_scopes(user_id, role_id, scope_type, scope_id, granted_by)
      VALUES ($1, $2, 'SELF', NULL, $1)`, [userId, patientRole.rows[0].role_id]);
    await client.query(`INSERT INTO user_role_scopes(user_id, role_id, scope_type, scope_id, granted_by)
      VALUES ($1, $2, 'ASSIGNED', NULL, $1)`, [userId, patientRole.rows[0].role_id]);
    const doctorId = randomUUID();
    await client.query(`INSERT INTO user_role_scopes(user_id, role_id, scope_type, scope_id, granted_by)
      VALUES ($1, $2, 'ASSIGNED', $3, $1)`, [userId, patientRole.rows[0].role_id, doctorId]);
    const assigned = await client.query<{ scope_id: string }>(
      "SELECT scope_id FROM user_role_scopes WHERE user_id=$1 AND role_id=$2 AND scope_type='ASSIGNED' AND scope_id IS NOT NULL",
      [userId, patientRole.rows[0].role_id],
    );
    assert.equal(assigned.rows[0].scope_id, doctorId);

    const key = `idempotency-${randomUUID()}`;
    const idempotency = [userId, 'test-operation', key, 'a'.repeat(64)];
    await client.query('INSERT INTO idempotency_records(principal_key, operation_scope, idempotency_key, request_hash) VALUES ($1, $2, $3, $4)', idempotency);
    await assert.rejects(
      client.query('INSERT INTO idempotency_records(principal_key, operation_scope, idempotency_key, request_hash) VALUES ($1, $2, $3, $4)', idempotency),
      (error: unknown) => (error as { code?: string }).code === '23505',
      'a principal/operation/idempotency key tuple must be unique',
    );
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    await client.query('SET search_path TO public').catch(() => undefined);
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await client.end();
  }
});
