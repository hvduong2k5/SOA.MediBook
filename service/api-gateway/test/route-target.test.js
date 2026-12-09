const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { routeTarget } = require('../src/route-target');

test('affected appointment routes forward to Scheduling', () => {
  const previous = process.env.SCHEDULING_SERVICE_URL;
  process.env.SCHEDULING_SERVICE_URL = 'http://scheduling:8084';
  try {
    assert.equal(routeTarget('/api/v1/affected-appointments'), 'http://scheduling:8084');
    assert.equal(routeTarget('/api/v1/affected-appointments/affected-123/resolve'), 'http://scheduling:8084');
    assert.equal(routeTarget('/api/v1/appointments/appointment-123'), 'http://scheduling:8084');
    assert.equal(routeTarget('/api/v1/admin/affected-appointments'), undefined);
    assert.equal(routeTarget('/api/v1/affected-appointments-extra'), undefined);
  } finally {
    if (previous === undefined) delete process.env.SCHEDULING_SERVICE_URL;
    else process.env.SCHEDULING_SERVICE_URL = previous;
  }
});

test('every OpenAPI path has an API Gateway route target', () => {
  const contractPath = path.resolve(__dirname, '../../../api-contract/api-contract.yaml');
  const contract = fs.readFileSync(contractPath, 'utf8');
  const paths = [...contract.matchAll(/^  (\/[^\n:]+):\s*$/gm)].map((match) => match[1]);
  assert.ok(paths.length > 0, 'OpenAPI paths should be found');

  const missing = paths.filter((route) => {
    const concretePath = route.replace(/\{[^}]+\}/g, '00000000-0000-4000-8000-000000000001');
    return routeTarget(concretePath) === undefined;
  });
  assert.deepEqual(missing, [], `Routes missing from Gateway: ${missing.join(', ')}`);
});

test('specific service routes do not fall through to neighboring path prefixes', () => {
  assert.equal(routeTarget('/api/v1/statistics/patients'), 'http://localhost:8082');
  assert.equal(routeTarget('/api/v1/statistics/clinical/completed-by-doctor'), 'http://localhost:8085');
  assert.equal(routeTarget('/api/v1/statistics/queues/daily'), 'http://localhost:8084');
  assert.equal(routeTarget('/api/v1/realtime/stream'), 'http://localhost:8086');
  assert.equal(routeTarget('/api/v1/queue-tickets-extra'), undefined);
  assert.equal(routeTarget('/api/v1/availability'), undefined);
  assert.equal(routeTarget('/api/v1/reminders'), undefined);
  assert.equal(routeTarget('/api/v1/admin/reminder-templates'), undefined);
});
