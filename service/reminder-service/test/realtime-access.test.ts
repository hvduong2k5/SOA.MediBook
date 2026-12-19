import test from 'node:test';
import assert from 'node:assert/strict';
import { canReceiveProjection } from '../src/realtime/realtime-access';
import type { Principal } from '../src/auth/auth.types';

const doctorId = '22222222-2222-4222-8222-222222222222';
const branchId = '33333333-3333-4333-8333-333333333333';

function principal(grants: NonNullable<Principal['grants']>): Principal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    permissions: [],
    dataScopes: [],
    branchIds: [],
    grants,
    expiresAt: Date.now() + 60_000,
  };
}

test('notification projection requires matching read and realtime grants for the same user', () => {
  const subject = principal([
    { permission: 'notification.read.self', scope: 'SELF' },
    { permission: 'realtime.patient.subscribe', scope: 'SELF' },
  ]);
  const projection = {
    eventId: 'notification-1',
    occurredAt: new Date().toISOString(),
    name: 'notification.created',
    audience: { userId: subject.userId },
    data: {},
  };

  assert.equal(canReceiveProjection(subject, projection), true);
  assert.equal(canReceiveProjection(subject, { ...projection, audience: { userId: '44444444-4444-4444-8444-444444444444' } }), false);
});

test('doctor projections require both grants scoped to the same doctor', () => {
  const subject = principal([
    { permission: 'realtime.doctor.subscribe', scope: 'ASSIGNED', doctorIds: [doctorId] },
    { permission: 'queue.read.assigned', scope: 'ASSIGNED', doctorIds: [doctorId] },
  ]);
  const projection = {
    eventId: 'queue-1',
    occurredAt: new Date().toISOString(),
    name: 'queue.ticket.called',
    audience: { doctorId },
    data: {},
  };

  assert.equal(canReceiveProjection(subject, projection), true);
  assert.equal(canReceiveProjection(subject, { ...projection, audience: { doctorId: branchId } }), false);
});

test('branch projection requires branch-scoped subscription and read grants', () => {
  const subject = principal([
    { permission: 'realtime.queue.subscribe', scope: 'BRANCH', branchIds: [branchId] },
    { permission: 'queue.read.all', scope: 'BRANCH', branchIds: [branchId] },
  ]);
  const projection = {
    eventId: 'queue-2',
    occurredAt: new Date().toISOString(),
    name: 'queue.board.updated',
    audience: { branchId },
    data: {},
  };

  assert.equal(canReceiveProjection(subject, projection), true);
  assert.equal(canReceiveProjection(subject, { ...projection, audience: { branchId: doctorId } }), false);
});
