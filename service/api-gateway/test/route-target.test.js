const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { routeTarget } = require('../src/route-target');

const contractPath = path.resolve(__dirname, '../../../api-contract/api-contract.yaml');
const contract = fs.readFileSync(contractPath, 'utf8');

test('every API contract path has a Gateway route', () => {
  const paths = [...contract.matchAll(/^  (\/[^:\r\n]+):\s*$/gm)].map((match) => match[1]);

  assert.ok(paths.length > 0, 'API contract paths should be discoverable');

  // Contract paths marked x-internal-only must stay off the public gateway.
  const internalOnlyPaths = new Set([
    '/api/v1/internal/auth/introspect',
    '/api/v1/internal/doctors/{doctorId}/account',
    '/api/v1/internal/scope/patients',
    '/api/v1/internal/queue-tickets/{queueTicketId}',
    '/api/v1/identity/internal/users/{userId}',
  ]);
  const unmapped = paths.filter((apiPath) => !internalOnlyPaths.has(apiPath) && routeTarget(apiPath) === undefined);
  assert.deepEqual(unmapped, [], `Unmapped API contract paths: ${unmapped.join(', ')}`);
});

test('routes contract areas to their owning services', () => {
  const expectedRoutes = new Map([
    ['/api/v2/provider/rooms/room-id', 'http://localhost:8083'],
    ['/api/v2/provider/doctor-schedules/schedule-id/publish', 'http://localhost:8083'],
    ['/api/v1/queue-tickets', 'http://localhost:8084'],
    ['/api/v1/queue-tickets/me', 'http://localhost:8084'],
    ['/api/v1/queue-transfer-histories', 'http://localhost:8084'],
    ['/api/v1/check-ins', 'http://localhost:8084'],
    ['/api/v1/walk-ins', 'http://localhost:8084'],
    ['/api/v1/slots', 'http://localhost:8084'],
    ['/api/v1/slot-reservations', 'http://localhost:8084'],
    ['/api/v1/statistics/appointments/daily', 'http://localhost:8084'],
    ['/api/v1/statistics/patients', 'http://localhost:8082'],
    ['/api/v1/statistics/clinical/completed-by-doctor', 'http://localhost:8085'],
    ['/api/v1/realtime/stream', 'http://localhost:8086'],
  ]);

  for (const [apiPath, target] of expectedRoutes) {
    assert.equal(routeTarget(apiPath), target, `${apiPath} should route to ${target}`);
  }
});

test('routes use segment boundaries and no longer contain dead prefixes', () => {
  assert.equal(routeTarget('/api/v2/provider-extra'), undefined);
  assert.equal(routeTarget('/api/v1/queue'), undefined);
  assert.equal(routeTarget('/api/v1/queue-tickets-extra'), undefined);
  assert.equal(routeTarget('/api/v1/availability'), undefined);
  assert.equal(routeTarget('/api/v1/reminders'), undefined);
  assert.equal(routeTarget('/api/v1/admin/reminder-policy'), undefined);
  assert.equal(routeTarget('/api/v1/internal/auth/introspect'), undefined);
  assert.equal(routeTarget('/api/v1/internal/doctors/doctor-1/account'), undefined);
  assert.equal(routeTarget('/api/v1/internal/patients/patient-1/account'), undefined);
  assert.equal(routeTarget('/api/v1/internal/scope/patients'), undefined);
  assert.equal(routeTarget('/api/v1/internal/queue-tickets/queue-1'), undefined);
  assert.equal(routeTarget('/api/v1/identity/internal/users/user-1'), undefined);
});
