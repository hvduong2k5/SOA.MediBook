import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { EntityManager } from 'typeorm';
import { RecipientAccountResolver } from '../src/reminder-events/recipient-account.resolver';

const patientId = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';
const doctorId = 'a11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const userId = 'c91d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const originalFetch = globalThis.fetch;

function config(values: Record<string, string>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function manager(links: { patients?: Map<string, string>; doctors?: Map<string, string> }): EntityManager {
  return {
    async query(sql: string, values: unknown[] = []) {
      if (sql.includes('FROM patient_account_links')) {
        const linked = links.patients?.get(String(values[0]));
        return linked ? [{ user_id: linked }] : [];
      }
      if (sql.includes('FROM doctor_account_links')) {
        const linked = links.doctors?.get(String(values[0]));
        return linked ? [{ user_id: linked }] : [];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as EntityManager;
}

function forbidFetch(): void {
  globalThis.fetch = (async () => { throw new Error('HTTP lookup must not be called'); }) as typeof fetch;
}

test('resolves patient account IDs from the local projection without HTTP', async () => {
  forbidFetch();
  try {
    const resolver = new RecipientAccountResolver(config({}));
    const links = manager({ patients: new Map([[patientId, userId]]) });
    assert.equal(await resolver.patientAccountId(links, patientId), userId);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('returns undefined for patients without a local link and never calls HTTP', async () => {
  forbidFetch();
  try {
    const resolver = new RecipientAccountResolver(config({}));
    assert.equal(await resolver.patientAccountId(manager({}), patientId), undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('resolves doctor account IDs from the local projection without HTTP', async () => {
  forbidFetch();
  try {
    const resolver = new RecipientAccountResolver(config({}));
    const links = manager({ doctors: new Map([[doctorId, userId]]) });
    assert.equal(await resolver.doctorAccountId(links, doctorId), userId);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('doctor projection miss falls back to the Provider internal endpoint with its service token', async () => {
  let requestedUrl = '';
  let authorization = '';
  globalThis.fetch = (async (input, init) => {
    requestedUrl = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    return Response.json({ data: { doctorId, userId } });
  }) as typeof fetch;
  try {
    const resolver = new RecipientAccountResolver(config({
      REMINDER_PROVIDER_API_URL: 'http://provider:8083/',
      REMINDER_PROVIDER_API_TOKEN: 'provider-service-token',
    }));
    assert.equal(await resolver.doctorAccountId(manager({}), doctorId), userId);
    assert.equal(requestedUrl, `http://provider:8083/api/v1/internal/doctors/${doctorId}/account`);
    assert.equal(authorization, 'Bearer provider-service-token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('doctor fallback returns undefined when the doctor has no Identity link', async () => {
  globalThis.fetch = (async () => Response.json({ data: { doctorId, userId: null } })) as typeof fetch;
  try {
    const resolver = new RecipientAccountResolver(config({
      REMINDER_PROVIDER_API_URL: 'http://provider:8083',
      REMINDER_PROVIDER_API_TOKEN: 'provider-service-token',
    }));
    assert.equal(await resolver.doctorAccountId(manager({}), doctorId), undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('doctor fallback rejects malformed account IDs and dependency failures', async () => {
  globalThis.fetch = (async () => Response.json({ data: { doctorId, userId: 'not-an-account-id' } })) as typeof fetch;
  try {
    const resolver = new RecipientAccountResolver(config({
      REMINDER_PROVIDER_API_URL: 'http://provider:8083',
      REMINDER_PROVIDER_API_TOKEN: 'provider-service-token',
    }));
    await assert.rejects(() => resolver.doctorAccountId(manager({}), doctorId), /provider_recipient_lookup_invalid_account_id/);
    globalThis.fetch = (async () => new Response(null, { status: 503 })) as typeof fetch;
    await assert.rejects(() => resolver.doctorAccountId(manager({}), doctorId), /provider_recipient_lookup_failed_503/);
    globalThis.fetch = (async () => new Response(null, { status: 404 })) as typeof fetch;
    await assert.rejects(() => resolver.doctorAccountId(manager({}), doctorId), /provider_recipient_profile_not_found/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
