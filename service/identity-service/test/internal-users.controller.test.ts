import assert from 'node:assert/strict';
import test from 'node:test';
import { InternalUsersController } from '../src/auth/auth.controller';

const userId = 'b2d23c85-94ef-4584-8436-5ba221e55f14';
const token = 'provider-service-token-for-test-0123';

function controller(rows: Array<{ status: string }>) {
  process.env.IDENTITY_PROVIDER_SERVICE_TOKEN = token;
  const db = {
    query: async (_sql: string, values: unknown[]) => {
      assert.deepEqual(values, [userId]);
      return { rows, rowCount: rows.length };
    },
  };
  return new InternalUsersController(db as never);
}

test('returns userId and status for a valid provider service token', async () => {
  const result = await controller([{ status: 'ACTIVE' }]).getUser(userId, `Bearer ${token}`);
  assert.deepEqual(result, { data: { userId, status: 'ACTIVE' } });
});

test('rejects a missing or wrong service token with SERVICE_AUTH_REQUIRED', async () => {
  const errors: unknown[] = [];
  for (const header of [undefined, 'Bearer wrong-token']) {
    try {
      await controller([{ status: 'ACTIVE' }]).getUser(userId, header);
      assert.fail('expected rejection');
    } catch (error) {
      errors.push((error as { getResponse?: () => unknown }).getResponse?.() ?? error);
    }
  }
  for (const body of errors) {
    assert.equal((body as { code?: string }).code, 'SERVICE_AUTH_REQUIRED');
  }
});

test('returns 404 body when the user does not exist', async () => {
  await assert.rejects(
    controller([]).getUser(userId, `Bearer ${token}`),
    (error: unknown) => {
      const body = (error as { getResponse?: () => { code?: string } }).getResponse?.();
      return body?.code === 'USER_NOT_FOUND';
    },
  );
});
