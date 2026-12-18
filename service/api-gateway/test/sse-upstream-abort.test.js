const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { generateKeyPairSync, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');

const issuer = 'https://identity.sse-abort.test';
const audience = 'medibook-gateway-sse-test';
const introspectionSecret = 'gateway-sse-test-service-credential';

let SignJWT;
let signingKey;
let identityServer;
let upstreamServer;
let gatewayProcess;
let gatewayUrl;
let upstreamUrl;
let gatewayOutput = '';
let upstreamClosed = false;

function listen(server) {
  server.listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => server.address().port);
}

async function signedToken() {
  return new SignJWT({ sid: randomUUID(), roles: ['DOCTOR'], grants: [{ permission: 'account.self.read', scope: 'ASSIGNED' }] })
    .setProtectedHeader({ alg: 'RS256', kid: signingKey.kid, typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(randomUUID())
    .setExpirationTime('5m')
    .sign(signingKey.privateKey);
}

async function waitForHealth(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (gatewayProcess.exitCode !== null) throw new Error(`Gateway exited with ${gatewayProcess.exitCode}`);
    try {
      const response = await fetch(`${gatewayUrl}/health`);
      if (response.ok) return;
    } catch {
      /* still binding its socket */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Gateway did not become healthy in time: ${gatewayOutput}`);
}

before(async () => {
  ({ SignJWT } = await import('jose'));
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = pair.publicKey.export({ format: 'jwk' });
  signingKey = { kid: 'sse-abort-key-v1', privateKey: pair.privateKey, jwk: { ...jwk, kid: 'sse-abort-key-v1', use: 'sig', alg: 'RS256' } };

  identityServer = createServer((request, response) => {
    if (request.url === '/.well-known/jwks.json') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ keys: [signingKey.jwk] }));
      return;
    }
    if (request.url === '/api/v1/internal/auth/introspect') {
      if (request.headers['x-identity-service-token'] !== introspectionSecret) {
        response.writeHead(401, { 'content-type': 'application/problem+json' });
        response.end(JSON.stringify({ code: 'INVALID_SERVICE_CREDENTIAL' }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: { active: true } }));
      return;
    }
    response.writeHead(404);
    response.end();
  });

  upstreamServer = createServer((request, response) => {
    if (request.url?.split('?')[0] !== '/api/v1/realtime/stream') {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    response.write(': ping\n\n');
    request.on('close', () => {
      upstreamClosed = true;
    });
    response.on('close', () => {
      upstreamClosed = true;
    });
  });

  const identityPort = await listen(identityServer);
  const upstreamPort = await listen(upstreamServer);
  upstreamUrl = `http://127.0.0.1:${upstreamPort}`;
  const probe = createServer();
  const gatewayPort = await listen(probe);
  await new Promise((resolve, reject) => probe.close((error) => (error ? reject(error) : resolve())));
  gatewayUrl = `http://127.0.0.1:${gatewayPort}`;

  gatewayProcess = spawn(process.execPath, [path.resolve(__dirname, '../dist/main.js')], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      GATEWAY_PORT: String(gatewayPort),
      JWT_ISSUER: issuer,
      JWT_AUDIENCE: audience,
      JWT_JWKS_URL: `http://127.0.0.1:${identityPort}/.well-known/jwks.json`,
      JWT_JWKS_COOLDOWN_MS: '1',
      IDENTITY_SERVICE_URL: `http://127.0.0.1:${identityPort}`,
      IDENTITY_INTROSPECTION_TOKEN: introspectionSecret,
      REMINDER_SERVICE_URL: upstreamUrl,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  gatewayProcess.stdout.on('data', (chunk) => {
    gatewayOutput += chunk.toString();
  });
  gatewayProcess.stderr.on('data', (chunk) => {
    gatewayOutput += chunk.toString();
  });
  await waitForHealth();
});

after(async () => {
  if (gatewayProcess && gatewayProcess.exitCode === null) {
    gatewayProcess.kill('SIGTERM');
    await Promise.race([once(gatewayProcess, 'exit'), new Promise((resolve) => setTimeout(resolve, 2_000))]);
  }
  if (identityServer?.listening) await new Promise((resolve) => identityServer.close(resolve));
  if (upstreamServer?.listening) await new Promise((resolve) => upstreamServer.close(resolve));
});

test('closing the SSE client also closes the proxied upstream connection', async () => {
  const token = await signedToken();
  const controller = new AbortController();
  const response = await fetch(`${gatewayUrl}/api/v1/realtime/stream`, {
    headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  assert.ok(response.body);
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);

  controller.abort();

  const deadline = Date.now() + 3_000;
  while (!upstreamClosed && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(upstreamClosed, true, 'upstream SSE request should be destroyed when the client aborts');
});
