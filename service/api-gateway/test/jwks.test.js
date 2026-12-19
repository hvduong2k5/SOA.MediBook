const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { generateKeyPairSync, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');

const issuer = 'https://identity.gateway.integration.test';
const audience = 'medibook-gateway-test';
const introspectionSecret = 'gateway-test-service-credential-only';
let SignJWT;
let identityServer;
let gatewayProcess;
let identityUrl;
let gatewayUrl;
let publishedKeys;
let introspectionStatus = 200;
let testSigningKeys;
let gatewayOutput = '';

function createRsaKey(kid) {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = pair.publicKey.export({ format: 'jwk' });
  return { kid, privateKey: pair.privateKey, jwk: { ...jwk, kid, use: 'sig', alg: 'RS256' } };
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function signedToken(key, options = {}) {
  let token = new SignJWT({ sid: randomUUID(), roles: ['ADMIN'], grants: [{ permission: 'account.self.read', scope: 'SELF' }] })
    .setProtectedHeader({ alg: 'RS256', kid: key.kid, typ: 'JWT' })
    .setIssuer(issuer).setAudience(options.audience ?? audience).setSubject(options.subject ?? randomUUID());
  token = options.expired
    ? token.setExpirationTime(Math.floor(Date.now() / 1000) - 10).setIssuedAt(Math.floor(Date.now() / 1000) - 20)
    : token.setExpirationTime('5m');
  return token.sign(key.privateKey);
}

async function waitForHealth(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (gatewayProcess.exitCode !== null) throw new Error(`Gateway exited with ${gatewayProcess.exitCode}`);
    try {
      const response = await fetch(`${gatewayUrl}/health`);
      if (response.ok) return;
    } catch { /* process is still binding its socket */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Gateway did not become healthy in time: ${gatewayOutput}`);
}

before(async () => {
  ({ SignJWT } = await import('jose'));
  testSigningKeys = [createRsaKey('gateway-key-v1'), createRsaKey('gateway-key-v2')];
  publishedKeys = [testSigningKeys[0].jwk];
  identityServer = createServer((request, response) => {
    if (request.url === '/.well-known/jwks.json') {
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' });
      response.end(JSON.stringify({ keys: publishedKeys }));
      return;
    }
    if (request.url === '/api/v1/internal/auth/introspect') {
      if (request.headers['x-identity-service-token'] !== introspectionSecret) {
        response.writeHead(401, { 'content-type': 'application/problem+json' });
        response.end(JSON.stringify({ code: 'INVALID_SERVICE_CREDENTIAL' }));
        return;
      }
      if (introspectionStatus !== 200) {
        response.writeHead(introspectionStatus, { 'content-type': 'application/problem+json' });
        response.end(JSON.stringify({ code: introspectionStatus === 401 ? 'SESSION_REVOKED' : 'IDENTITY_UNAVAILABLE' }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: { active: true } }));
      return;
    }
    if (request.url === '/api/v1/auth/me') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: { gatewayValidated: true } }));
      return;
    }
    if (request.url === '/api/v1/auth/logout') {
      introspectionStatus = 401;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: {}, message: 'Signed out.' }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  const identityPort = await listen(identityServer);
  identityUrl = `http://127.0.0.1:${identityPort}`;
  const portProbe = createServer();
  const gatewayPort = await listen(portProbe);
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()));
  gatewayUrl = `http://127.0.0.1:${gatewayPort}`;
  gatewayProcess = spawn(process.execPath, [path.resolve(__dirname, '../dist/main.js')], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      GATEWAY_PORT: String(gatewayPort),
      JWT_ISSUER: issuer,
      JWT_AUDIENCE: audience,
      JWT_JWKS_URL: `${identityUrl}/.well-known/jwks.json`,
      JWT_JWKS_COOLDOWN_MS: '1',
      IDENTITY_SERVICE_URL: identityUrl,
      IDENTITY_INTROSPECTION_TOKEN: introspectionSecret,
      GATEWAY_RATE_LIMIT_MAX_REQUESTS: '5',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  gatewayProcess.stdout.on('data', (chunk) => { gatewayOutput += chunk.toString(); });
  gatewayProcess.stderr.on('data', (chunk) => { gatewayOutput += chunk.toString(); });
  await waitForHealth();
});

after(async () => {
  if (gatewayProcess && gatewayProcess.exitCode === null) {
    gatewayProcess.kill('SIGTERM');
    await Promise.race([once(gatewayProcess, 'exit'), new Promise((resolve) => setTimeout(resolve, 2_000))]);
  }
  if (identityServer?.listening) await new Promise((resolve) => identityServer.close(resolve));
});

test('gateway verifies a real RS256 token via JWKS and introspects its active Identity session', async () => {
  introspectionStatus = 200;
  const token = await signedToken(testSigningKeys[0]);
  const response = await fetch(`${gatewayUrl}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { data: { gatewayValidated: true } });
});

test('gateway rejects a repeated logout after Identity revokes the session', async () => {
  introspectionStatus = 200;
  const token = await signedToken(testSigningKeys[0]);
  const logout = () => fetch(`${gatewayUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: 'logout-retry-refresh-token' }),
  });
  const firstLogout = await logout();
  assert.equal(firstLogout.status, 200);
  assert.deepEqual(await firstLogout.json(), { data: {}, message: 'Signed out.' });
  const repeatedLogout = await logout();
  assert.equal(repeatedLogout.status, 401);
  assert.equal((await repeatedLogout.json()).code, 'SESSION_REVOKED');

  const protectedRequest = await fetch(`${gatewayUrl}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(protectedRequest.status, 401);
  assert.equal((await protectedRequest.json()).code, 'SESSION_REVOKED');
  introspectionStatus = 200;
});

test('gateway rejects expired, wrong-audience, and unknown-kid tokens with 401', async () => {
  const wrongAudience = await signedToken(testSigningKeys[0], { audience: 'another-service' });
  const expired = await signedToken(testSigningKeys[0], { expired: true });
  const unknownKey = { ...testSigningKeys[0], kid: 'not-published' };
  const unsigned = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({
    iss: issuer, aud: audience, sub: randomUUID(), sid: randomUUID(), exp: Math.floor(Date.now() / 1000) + 60,
  })).toString('base64url')}.`;
  for (const token of [wrongAudience, expired, await signedToken(unknownKey), unsigned]) {
    const response = await fetch(`${gatewayUrl}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'INVALID_TOKEN');
  }
});

test('gateway refreshes the cached JWKS after key rotation and rejects revoked Identity sessions', async () => {
  publishedKeys = [testSigningKeys[0].jwk, testSigningKeys[1].jwk];
  const rotatedToken = await signedToken(testSigningKeys[1]);
  const rotated = await fetch(`${gatewayUrl}/api/v1/auth/me`, { headers: { authorization: `Bearer ${rotatedToken}` } });
  assert.equal(rotated.status, 200);

  introspectionStatus = 401;
  const revokedToken = await signedToken(testSigningKeys[0]);
  const revoked = await fetch(`${gatewayUrl}/api/v1/auth/me`, { headers: { authorization: `Bearer ${revokedToken}` } });
  assert.equal(revoked.status, 401);
  assert.equal((await revoked.json()).code, 'SESSION_REVOKED');

  introspectionStatus = 503;
  const unavailableToken = await signedToken(testSigningKeys[0]);
  const unavailable = await fetch(`${gatewayUrl}/api/v1/auth/me`, { headers: { authorization: `Bearer ${unavailableToken}` } });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('retry-after'), '5');
});

test('gateway returns a documented 429 response after the client rate limit is reached', async () => {
  introspectionStatus = 200;
  // Rate limiting buckets verified requests by JWT sub, so reuse one subject here.
  const subject = randomUUID();
  let limited;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const token = await signedToken(testSigningKeys[0], { subject });
    const response = await fetch(`${gatewayUrl}/api/v1/auth/me`, { headers: { authorization: `Bearer ${token}` } });
    if (response.status === 429) {
      limited = response;
      break;
    }
    assert.equal(response.status, 200);
  }
  assert.ok(limited, 'expected rate limiter to reject a request above the configured limit');
  assert.match(limited.headers.get('content-type') ?? '', /^application\/problem\+json/);
  assert.equal((await limited.json()).code, 'RATE_LIMITED');
  assert.equal(limited.headers.get('x-ratelimit-limit'), '5');
  assert.ok(Number(limited.headers.get('x-ratelimit-reset')) > 0);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
});
