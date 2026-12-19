import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePatientId } from '../src/patient-link/patient-id.resolver';

const patientGrants = { roles: ['PATIENT'], scopedGrants: [{ scope: 'SELF' }] };

function client(rows: Array<{ patient_id: string }>) {
  let calls = 0;
  return {
    value: {
      async query() { calls += 1; return { rows }; },
    },
    calls: () => calls,
  };
}

test('returns the locally linked patient ID', async () => {
  const db = client([{ patient_id: '33333333-3333-4333-8333-333333333333' }]);
  assert.equal(await resolvePatientId(db.value as never, 'user-1', patientGrants), '33333333-3333-4333-8333-333333333333');
  assert.equal(db.calls(), 1);
});

test('returns undefined when no local mapping exists', async () => {
  const db = client([]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error('Consumer HTTP must not be called'); }) as typeof fetch;
  try {
    assert.equal(await resolvePatientId(db.value as never, 'user-1', patientGrants), undefined);
    assert.equal(db.calls(), 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not query for a user without a PATIENT SELF grant', async () => {
  const db = client([]);
  assert.equal(await resolvePatientId(db.value as never, 'user-1', { roles: ['STAFF'], scopedGrants: [] }), undefined);
  assert.equal(db.calls(), 0);
});
