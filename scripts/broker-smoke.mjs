#!/usr/bin/env node
/**
 * Smoke test for the shared local broker (issue #208).
 *
 * Verifies that exchange `clinic.events` exists, publishes one
 * `consumer.patient.profile.created.v1` message through the management API,
 * and consumes it back from `q.notification.patient-profile-created`
 * (a queue asserted by Reminder service; start Reminder at least once so
 * the queue and binding exist). The consumed message is ACKed by the get.
 *
 * Usage: node scripts/broker-smoke.mjs
 * Env:   BROKER_MANAGEMENT_URL, BROKER_MANAGEMENT_PORT,
 *        RABBITMQ_DEFAULT_USER, RABBITMQ_DEFAULT_PASS
 */
const managementBase =
  process.env.BROKER_MANAGEMENT_URL ??
  `http://localhost:${process.env.BROKER_MANAGEMENT_PORT ?? 15672}`;
const user = process.env.RABBITMQ_DEFAULT_USER ?? 'medibook';
const password = process.env.RABBITMQ_DEFAULT_PASS ?? 'medibook_local_only';
const authorization = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const queue = 'q.notification.patient-profile-created';
const routingKey = 'consumer.patient.profile.created.v1';

async function api(path, init = {}) {
  const response = await fetch(`${managementBase}${path}`, {
    ...init,
    headers: {
      authorization,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} -> ${response.status}`);
  }
  return response.status === 204 ? null : response.json().catch(() => null);
}

function fail(message) {
  console.error(`broker-smoke: FAIL - ${message}`);
  process.exit(1);
}

const exchange = await api('/api/exchanges/%2F/clinic.events').catch(() => null);
if (!exchange) {
  fail('exchange clinic.events not found. Start the shared broker first: docker compose -f compose.broker.yaml up -d --wait');
}
console.log(`broker-smoke: exchange clinic.events (${exchange.type}, durable=${exchange.durable}) found`);

const queueInfo = await api(`/api/queues/%2F/${encodeURIComponent(queue)}`).catch(() => null);
if (!queueInfo) {
  fail(`queue ${queue} not found. Start Reminder service once so it asserts its queues (compose only provisions exchanges).`);
}
console.log(`broker-smoke: queue ${queue} found`);

const eventId = crypto.randomUUID();
const payload = JSON.stringify({
  eventId,
  eventType: routingKey,
  eventVersion: 1,
  occurredAt: new Date().toISOString(),
  producer: 'CONSUMER_SERVICE',
  correlationId: crypto.randomUUID(),
  aggregateId: crypto.randomUUID(),
  aggregateVersion: 1,
  data: {
    patientId: crypto.randomUUID(),
    userId: crypto.randomUUID(),
    profileCreatedAt: new Date().toISOString(),
    profileStatus: 'ACTIVE',
  },
});

const published = await api('/api/exchanges/%2F/clinic.events/publish', {
  method: 'POST',
  body: JSON.stringify({ properties: {}, routing_key: routingKey, payload, payload_encoding: 'string' }),
});
if (!published?.routed) {
  fail(`message was not routed to any queue (routing_key=${routingKey}); check the binding for ${queue}.`);
}
console.log('broker-smoke: message routed by clinic.events');

for (let attempt = 0; attempt < 20; attempt += 1) {
  const messages = await api(`/api/queues/%2F/${encodeURIComponent(queue)}/get`, {
    method: 'POST',
    body: JSON.stringify({ count: 1, ackmode: 'ack_requeue_false', encoding: 'auto' }),
  });
  const message = messages?.[0];
  if (message) {
    const parsed = JSON.parse(message.payload);
    if (parsed.eventId === eventId) {
      console.log(`broker-smoke: OK - consumed and ACKed ${routingKey} from ${queue}`);
      process.exit(0);
    }
    // Not our message (left from a previous run): requeue is not possible on
    // this path because ackmode already consumed it; surface it for visibility.
    console.warn(`broker-smoke: consumed foreign message eventId=${parsed.eventId}; keep polling`);
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}

fail(`timed out waiting for eventId=${eventId} in ${queue}`);
