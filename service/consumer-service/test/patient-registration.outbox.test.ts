import test from 'node:test';
import assert from 'node:assert/strict';
import { PatientRegistrationService } from '../src/patient-registration.service';

const patientId = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';
const userId = 'c91d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const createdAt = new Date('2026-12-02T09:00:00.000Z');

function fakePool() {
  let alreadyCreated = false;
  const outboxPayloads: Array<Record<string, unknown>> = [];
  const client = {
    async query(sql: string, values: unknown[] = []) {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
      if (sql.includes('INSERT INTO patients')) {
        if (alreadyCreated) return { rows: [] };
        alreadyCreated = true;
        return { rows: [{ patient_id: patientId, created_at: createdAt, profile_status: 'ACTIVE' }] };
      }
      if (sql.includes('INSERT INTO outbox_events')) {
        outboxPayloads.push(JSON.parse(String(values[3])) as Record<string, unknown>);
        return { rows: [] };
      }
      if (sql.includes('FROM patients WHERE user_id')) {
        return { rows: [{ patient_id: patientId, patient_code: 'PAT-DEMO', first_name: 'An', middle_name: null,
          last_name: 'Nguyen', date_of_birth: null, gender: 'UNKNOWN' }] };
      }
      throw new Error(`Unexpected SQL in fake pool: ${sql}`);
    },
    release() {},
  };
  return {
    outboxPayloads,
    pool: { connect: async () => client } as never,
  };
}

test('profile creation writes one contract-shaped outbox event and retries do not duplicate it', async () => {
  const { pool, outboxPayloads } = fakePool();
  const service = new PatientRegistrationService(pool);
  const request = {
    userId,
    patientCode: 'PAT-DEMO',
    firstName: 'An',
    lastName: 'Nguyen',
    gender: 'UNKNOWN' as const,
  };

  const first = await service.createOnce(request, 'register-key', 'identity-register-123');
  const retry = await service.createOnce(request, 'register-key', 'identity-register-123');

  assert.equal(first.data.patientId, patientId);
  assert.equal(first.data.userId, userId);
  assert.notEqual(first.data.patientId, first.data.userId);
  assert.equal(retry.data.patientId, patientId);
  assert.equal(outboxPayloads.length, 1);

  const event = outboxPayloads[0] as {
    eventType: string;
    correlationId: string;
    data: { patientId: string; userId: string; profileCreatedAt: string; profileStatus: string };
  };
  assert.equal(event.eventType, 'consumer.patient.profile.created.v1');
  assert.equal(event.correlationId, 'identity-register-123');
  assert.deepEqual(event.data, {
    patientId,
    userId,
    profileCreatedAt: createdAt.toISOString(),
    profileStatus: 'ACTIVE',
  });
});
