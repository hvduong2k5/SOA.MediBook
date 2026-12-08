import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import { RecipientAccountResolver } from '../src/reminder-events/recipient-account.resolver';

const patientId = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';
const doctorId = 'a11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const userId = 'c91d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const originalFetch = globalThis.fetch;

function config(values: Record<string, string>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

test('resolves patient profile IDs to a distinct IAM account ID using the service token', async () => {
  let requestedUrl = '';
  let authorization = '';
  globalThis.fetch = (async (input, init) => {
    requestedUrl = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    return Response.json({ data: { patientId, userId } });
  }) as typeof fetch;
  try {
    const resolver = new RecipientAccountResolver(config({
      REMINDER_CONSUMER_API_URL: 'http://consumer:8082',
      REMINDER_CONSUMER_API_TOKEN: 'service-token',
    }));
    assert.equal(await resolver.patientAccountId(patientId), userId);
    assert.equal(requestedUrl, `http://consumer:8082/api/v1/internal/patients/${patientId}/account`);
    assert.equal(authorization, 'Bearer service-token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('returns no account for a profile without an Identity link', async () => {
  globalThis.fetch = (async () => Response.json({ data: { patientId, userId: null } })) as typeof fetch;
  try {
    const resolver = new RecipientAccountResolver(config({
      REMINDER_CONSUMER_API_URL: 'http://consumer:8082',
      REMINDER_CONSUMER_API_TOKEN: 'service-token',
    }));
    assert.equal(await resolver.patientAccountId(patientId), undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('resolves doctor profile IDs to their IAM account IDs', async () => {
  let requestedUrl = '';
  globalThis.fetch = (async (input) => {
    requestedUrl = String(input);
    return Response.json({ data: { doctorId, userId } });
  }) as typeof fetch;
  try {
    const resolver = new RecipientAccountResolver(config({
      REMINDER_PROVIDER_API_URL: 'http://provider:8083/',
      REMINDER_PROVIDER_API_TOKEN: 'provider-service-token',
    }));
    assert.equal(await resolver.doctorAccountId(doctorId), userId);
    assert.equal(requestedUrl, `http://provider:8083/api/v1/internal/doctors/${doctorId}/account`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects malformed account IDs and dependency failures', async () => {
  globalThis.fetch = (async () => Response.json({ data: { patientId, userId: 'not-an-account-id' } })) as typeof fetch;
  try {
    const resolver = new RecipientAccountResolver(config({
      REMINDER_CONSUMER_API_URL: 'http://consumer:8082',
      REMINDER_CONSUMER_API_TOKEN: 'service-token',
    }));
    await assert.rejects(() => resolver.patientAccountId(patientId), /consumer_recipient_lookup_invalid_account_id/);
    globalThis.fetch = (async () => new Response(null, { status: 503 })) as typeof fetch;
    await assert.rejects(() => resolver.patientAccountId(patientId), /consumer_recipient_lookup_failed_503/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
