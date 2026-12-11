import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePatientProfileCreatedEvent, PermanentEventError } from '../src/patient-link/patient-profile-created.event';

const valid = {
  eventId: '11111111-1111-4111-8111-111111111111',
  eventType: 'consumer.patient.profile.created.v1',
  eventVersion: 1,
  occurredAt: '2026-01-01T00:00:00.000Z',
  producer: 'CONSUMER_SERVICE',
  correlationId: 'corr-1',
  aggregateId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: 1,
  data: {
    patientId: '33333333-3333-4333-8333-333333333333',
    userId: '44444444-4444-4444-8444-444444444444',
    profileCreatedAt: '2026-01-01T00:00:00.000Z',
    profileStatus: 'ACTIVE',
  },
};

test('accepts a valid envelope', () => {
  assert.equal(parsePatientProfileCreatedEvent(valid).data.patientId, valid.data.patientId);
});

test('rejects wrong eventType', () => {
  assert.throws(() => parsePatientProfileCreatedEvent({ ...valid, eventType: 'x' }), PermanentEventError);
});

test('rejects eventVersion 2', () => {
  assert.throws(() => parsePatientProfileCreatedEvent({ ...valid, eventVersion: 2 }), PermanentEventError);
});

test('rejects non-UUID patientId', () => {
  assert.throws(() => parsePatientProfileCreatedEvent({ ...valid, data: { ...valid.data, patientId: 'P-789' } }), PermanentEventError);
});

test('rejects missing userId', () => {
  const { userId: _userId, ...data } = valid.data;
  assert.throws(() => parsePatientProfileCreatedEvent({ ...valid, data }), PermanentEventError);
});

test('rejects unknown top-level and data fields', () => {
  assert.throws(() => parsePatientProfileCreatedEvent({ ...valid, extra: 1 }), PermanentEventError);
  assert.throws(() => parsePatientProfileCreatedEvent({ ...valid, data: { ...valid.data, extra: 1 } }), PermanentEventError);
});
