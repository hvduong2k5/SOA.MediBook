import assert from 'node:assert/strict';
import test from 'node:test';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';

const userId = 'b2d23c85-94ef-4584-8436-5ba221e55f14';
const sessionId = '6228e8b4-48cb-4a30-a1f2-4d202c5922ef';

test('allows a valid revoked-session token to reach logout for idempotent retry', async () => {
  let sessionLookups = 0;
  const request: { method: string; path: string; user?: unknown; header(name: string): string | undefined } = {
    method: 'POST',
    path: '/api/v1/auth/logout',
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
  const db = { query: async () => { sessionLookups += 1; return { rowCount: 0 }; } };
  const guard = new JwtAuthGuard(keys as never, db as never);

  assert.equal(await guard.canActivate(context as never), true);
  assert.equal(sessionLookups, 0, 'logout retries must not require an active session');
  assert.equal((request.user as { sessionId: string }).sessionId, sessionId);
});
