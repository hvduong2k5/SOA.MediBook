const test = require('node:test');
const assert = require('node:assert/strict');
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
