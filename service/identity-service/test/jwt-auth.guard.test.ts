import assert from 'node:assert/strict';
import test from 'node:test';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';

const userId = 'b2d23c85-94ef-4584-8436-5ba221e55f14';
const sessionId = '6228e8b4-48cb-4a30-a1f2-4d202c5922ef';

function setup(path: string, sessionActive: boolean) {
  let sessionLookups = 0;
  const request: { method: string; path: string; user?: unknown; header(name: string): string | undefined } = {
    method: path.endsWith('/logout') ? 'POST' : 'GET',
    path,
    header: (name) => name.toLowerCase() === 'authorization' ? 'Bearer signed-token' : undefined,
  };
  const context = { switchToHttp: () => ({ getRequest: () => request }) };
  const keys = {
    verifyAccessToken: async () => ({
      sub: userId,
      sid: sessionId,
      exp: Math.floor(Date.now() / 1000) + 60,
      roles: ['PATIENT'],
      grants: [{ permission: 'account.self.update', scope: 'SELF' }],
    }),
  };
  const db = { query: async () => { sessionLookups += 1; return { rowCount: sessionActive ? 1 : 0 }; } };
  return { guard: new JwtAuthGuard(keys as never, db as never), context, request, lookups: () => sessionLookups };
}

test('rejects a revoked-session token on protected routes', async () => {
  const { guard, context, lookups } = setup('/api/v1/auth/me', false);
  await assert.rejects(() => guard.canActivate(context as never));
  assert.equal(lookups(), 1);
});

test('rejects repeat logout after the session is revoked', async () => {
  const { guard, context, lookups } = setup('/api/v1/auth/logout', false);
  await assert.rejects(() => guard.canActivate(context as never));
  assert.equal(lookups(), 1);
});

test('allows logout while the session is active', async () => {
  const { guard, context, request, lookups } = setup('/api/v1/auth/logout', true);
  assert.equal(await guard.canActivate(context as never), true);
  assert.equal(lookups(), 1);
  assert.equal((request.user as { sessionId: string }).sessionId, sessionId);
});
