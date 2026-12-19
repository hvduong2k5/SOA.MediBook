import test from 'node:test';
import assert from 'node:assert/strict';
import type { Pool, PoolClient, QueryResult } from 'pg';
import { PatientProfileCreatedEvent, PermanentEventError } from '../src/patient-link/patient-profile-created.event';
import { PatientLinkRepository } from '../src/patient-link/patient-link.repository';

const event: PatientProfileCreatedEvent = {
  eventId: '11111111-1111-4111-8111-111111111111',
  eventType: 'consumer.patient.profile.created.v1',
  eventVersion: 1,
  occurredAt: '2026-01-01T00:00:00.000Z',
  producer: 'CONSUMER_SERVICE',
  correlationId: 'corr-1',
  aggregateId: '33333333-3333-4333-8333-333333333333',
  aggregateVersion: 1,
  data: {
    patientId: '33333333-3333-4333-8333-333333333333',
    userId: '44444444-4444-4444-8444-444444444444',
    profileCreatedAt: '2026-01-01T00:00:00.000Z',
    profileStatus: 'ACTIVE',
  },
};

type State = { duplicate?: boolean; failed?: boolean; missingUser?: boolean; currentPatientId?: string; patientOwner?: string };

function repository(state: State) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const client = {
    async query(sql: string, params: unknown[] = []): Promise<QueryResult<any>> {
      statements.push(sql.replace(/\s+/g, ' ').trim());
      values.push(params);
      if (sql.includes('INSERT INTO processed_events')) {
        if (sql.includes("'FAILED'")) {
          if (state.failed) return result([]);
          state.failed = true;
          return result([{ event_id: event.eventId }]);
        }
        return result(state.duplicate || state.failed ? [] : [{ event_id: event.eventId }]);
      }
      if (sql.includes('SELECT user_id FROM users')) return result(state.missingUser ? [] : [{ user_id: event.data.userId }]);
      if (sql.includes('SELECT patient_id FROM user_patient_profiles')) {
        return result(state.currentPatientId ? [{ patient_id: state.currentPatientId }] : []);
      }
      if (sql.includes('SELECT user_id FROM user_patient_profiles')) {
        return result(state.patientOwner ? [{ user_id: state.patientOwner }] : []);
      }
      return result([]);
    },
    release() {},
  };
  const db = {
    async connect() { return client; },
    async query(sql: string, params: unknown[] = []) {
      statements.push(sql.replace(/\s+/g, ' ').trim());
      values.push(params);
      return result([]);
    },
  } as unknown as Pool;
  return { repository: new PatientLinkRepository(db), statements, values };
}

function result<T extends Record<string, unknown>>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length, command: '', oid: 0, fields: [] };
}

test('duplicate event commits and skips mapping writes', async () => {
  const harness = repository({ duplicate: true });
  assert.equal(await harness.repository.link(event), 'DUPLICATE');
  assert.ok(harness.statements.includes('COMMIT'));
  assert.ok(!harness.statements.some((sql) => /INSERT INTO user_patient_profiles|UPDATE user_patient_profiles/.test(sql)));
  assert.ok(!harness.statements.some((sql) => sql.includes('identity_audit_logs')));
});

test('new link writes the mapping, audit record, and processed status in one transaction', async () => {
  const harness = repository({});
  assert.equal(await harness.repository.link(event), 'APPLIED');
  assert.ok(harness.statements.includes('BEGIN'));
  assert.ok(harness.statements.some((sql) => sql.startsWith('INSERT INTO user_patient_profiles')));
  assert.ok(harness.statements.some((sql) => sql.includes('identity_audit_logs')));
  assert.ok(harness.statements.some((sql) => sql.includes("status='PROCESSED'")));
  assert.ok(harness.statements.includes('COMMIT'));
});

test('same mapping is unchanged and still writes one success audit record', async () => {
  const harness = repository({ currentPatientId: event.data.patientId });
  assert.equal(await harness.repository.link(event), 'UNCHANGED');
  assert.equal(harness.statements.filter((sql) => sql.includes('identity_audit_logs')).length, 1);
  const audit = harness.statements.find((sql) => sql.includes('identity_audit_logs'))!;
  const auditMetadata = harness.values[harness.statements.indexOf(audit)][0];
  assert.deepEqual(JSON.parse(String(auditMetadata)), {
    eventId: event.eventId,
    correlationId: event.correlationId,
    eventType: event.eventType,
  });
  assert.ok(harness.statements.some((sql) => sql.includes("status='PROCESSED'")));
});

test('event before the Identity user exists rolls back and remains retryable', async () => {
  const harness = repository({ missingUser: true });
  await assert.rejects(harness.repository.link(event), /patient_profile_user_not_available/);
  assert.ok(harness.statements.includes('ROLLBACK'));
  assert.ok(!harness.statements.some((sql) => sql.includes('identity_audit_logs')));
  assert.ok(!harness.statements.includes('COMMIT'));
});

test('patient ID owned by another user rolls back, audits only event metadata, and fails permanently', async () => {
  const harness = repository({ patientOwner: '55555555-5555-4555-8555-555555555555' });
  await assert.rejects(harness.repository.link(event), (error) =>
    error instanceof PermanentEventError && error.reason === 'patient_id_linked_to_other_user');
  assert.ok(harness.statements.includes('ROLLBACK'));
  const audit = harness.statements.find((sql) => sql.includes('identity_audit_logs'));
  assert.ok(audit);
  const auditValues = harness.values[harness.statements.indexOf(audit!)];
  assert.equal(String(auditValues[0]).includes(event.data.patientId), false);
  assert.equal(String(auditValues[0]).includes(event.data.userId), false);
});

test('redelivered permanent conflict is acknowledged as duplicate without a second audit', async () => {
  const harness = repository({ patientOwner: '55555555-5555-4555-8555-555555555555' });
  await assert.rejects(harness.repository.link(event), /patient_id_linked_to_other_user/);
  assert.equal(await harness.repository.link(event), 'DUPLICATE');
  assert.equal(harness.statements.filter((sql) => sql.includes('identity_audit_logs')).length, 1);
  assert.equal(harness.statements.filter((sql) => sql === 'COMMIT').length, 2);
});
