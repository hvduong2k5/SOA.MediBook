const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { parseCorsOrigins, isAllowedOrigin, DEFAULT_CORS_ORIGINS } = require('../src/cors.ts');
const { applySecurityHeaders } = require('../src/security-headers.ts');
const { stripClientSuppliedHeaders } = require('../src/header-hygiene.ts');
const { sendProblem } = require('../src/problem-details.ts');
const { SseConnectionLimiter } = require('../src/sse-connection-limiter.ts');

const allowedOrigin = 'https://app.example.test';
let gatewayProcess;
let gatewayOutput = '';
let gatewayUrl;
let downstreamServer;

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function waitFor(gatewayPort, pathName, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (gatewayProcess.exitCode !== null) throw new Error(`Gateway exited with ${gatewayProcess.exitCode}: ${gatewayOutput}`);
    try {
      const response = await fetch(`${gatewayUrl}${pathName}`);
      if (response.ok) return;
    } catch { /* still binding */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Gateway did not become ready: ${gatewayOutput}`);
}

before(async () => {
  downstreamServer = createServer((request, response) => {
    const pathname = request.url.split('?')[0];
    if (pathname === '/.well-known/jwks.json') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ keys: [] }));
      return;
    }
    if (pathname === '/api/v1/auth/login' && request.method === 'POST') {
      const chunks = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ data: { ok: true } }));
      });
      return;
    }
    if (pathname === '/api/v1/provider/doctors') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        data: {
          seenXUserId: request.headers['x-user-id'] ?? null,
          seenXIdentityServiceToken: request.headers['x-identity-service-token'] ?? null,
          seenXInternal: request.headers['x-internal-secret'] ?? null,
          seenCorrelationId: request.headers['x-correlation-id'] ?? null,
        },
      }));
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ code: 'DOWNSTREAM_404' }));
  });
  const downstreamPort = await listen(downstreamServer);
  const downstreamUrl = `http://127.0.0.1:${downstreamPort}`;

  const portProbe = createServer();
  const gatewayPort = await listen(portProbe);
  await new Promise((resolve, reject) => portProbe.close((error) => (error ? reject(error) : resolve())));
  gatewayUrl = `http://127.0.0.1:${gatewayPort}`;

  gatewayProcess = spawn(process.execPath, [path.resolve(__dirname, '../dist/main.js')], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      GATEWAY_PORT: String(gatewayPort),
      GATEWAY_LOG_LEVEL: 'silent',
      GATEWAY_CORS_ORIGINS: `http://localhost:5173,${allowedOrigin}`,
      GATEWAY_RATE_LIMIT_MAX_REQUESTS: '100',
      GATEWAY_RATE_LIMIT_WINDOW_MS: '60000',
      GATEWAY_AUTH_RATE_LIMIT_MAX_REQUESTS: '2',
      GATEWAY_AUTH_RATE_LIMIT_WINDOW_MS: '60000',
      JWT_ISSUER: 'https://identity.gateway.hardening.test',
      JWT_AUDIENCE: 'medibook-gateway-hardening-test',
      JWT_JWKS_URL: `${downstreamUrl}/.well-known/jwks.json`,
      IDENTITY_SERVICE_URL: downstreamUrl,
      PROVIDER_SERVICE_URL: downstreamUrl,
      IDENTITY_INTROSPECTION_TOKEN: 'gateway-hardening-test-secret',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  gatewayProcess.stdout.on('data', (chunk) => { gatewayOutput += chunk.toString(); });
  gatewayProcess.stderr.on('data', (chunk) => { gatewayOutput += chunk.toString(); });
  await waitFor(gatewayPort, '/ready');
});

after(async () => {
  if (gatewayProcess && gatewayProcess.exitCode === null) {
    gatewayProcess.kill('SIGTERM');
    await Promise.race([once(gatewayProcess, 'exit'), new Promise((resolve) => setTimeout(resolve, 2_000))]);
  }
  if (downstreamServer?.listening) await new Promise((resolve) => downstreamServer.close(resolve));
});

test('cors helpers parse the allowlist and default to local origins', () => {
  assert.deepEqual(parseCorsOrigins(undefined), DEFAULT_CORS_ORIGINS);
  assert.deepEqual(parseCorsOrigins(''), DEFAULT_CORS_ORIGINS);
  assert.deepEqual(parseCorsOrigins(' https://a.test , https://b.test '), ['https://a.test', 'https://b.test']);
  assert.equal(isAllowedOrigin('https://a.test', ['https://a.test']), true);
  assert.equal(isAllowedOrigin('https://evil.test', ['https://a.test']), false);
});

test('security headers are applied without HSTS outside production', () => {
  const dev = new Map();
  applySecurityHeaders((name, value) => dev.set(name, value), false);
  assert.equal(dev.get('x-content-type-options'), 'nosniff');
  assert.equal(dev.get('x-frame-options'), 'DENY');
  assert.equal(dev.get('referrer-policy'), 'no-referrer');
  assert.equal(dev.has('strict-transport-security'), false);

  const prod = new Map();
  applySecurityHeaders((name, value) => prod.set(name, value), true);
  assert.match(prod.get('strict-transport-security'), /^max-age=\d+/);
});

test('header hygiene strips spoofed identity and internal headers', () => {
  const headers = {
    'x-user-id': 'spoofed',
    'x-user-roles': 'ADMIN',
    'x-data-scopes': 'GLOBAL',
    'x-identity-service-token': 'spoofed-token',
    'x-internal-secret': 'spoofed',
    'x-correlation-id': 'keep-me',
    authorization: 'Bearer keep-me-too',
  };
  stripClientSuppliedHeaders(headers);
  assert.deepEqual(Object.keys(headers).sort(), ['authorization', 'x-correlation-id']);
});

test('sendProblem writes application/problem+json', () => {
  const headers = {};
  const fakeResponse = {
    statusCode: undefined,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    send(body) { this.body = body; },
  };
  sendProblem(fakeResponse, 429, 'RATE_LIMITED', 'slow down', 'trace-1');
  assert.equal(fakeResponse.statusCode, 429);
  assert.equal(headers['content-type'], 'application/problem+json');
  const body = JSON.parse(fakeResponse.body);
  assert.equal(body.code, 'RATE_LIMITED');
  assert.equal(body.traceId, 'trace-1');
});

test('SSE connection limiter enforces the configured maximum', () => {
  const limiter = new SseConnectionLimiter(2);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), false);
  assert.equal(limiter.activeConnections, 2);
  limiter.release();
  assert.equal(limiter.activeConnections, 1);
  assert.equal(limiter.tryAcquire(), true);
  limiter.release();
  limiter.release();
  limiter.release();
  assert.equal(limiter.activeConnections, 0);
  assert.throws(() => new SseConnectionLimiter(-1));
});

test('GET /ready returns 200 with security headers and no x-powered-by', async () => {
  const response = await fetch(`${gatewayUrl}/ready`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ready' });
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('strict-transport-security'), null);
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.ok(response.headers.get('x-correlation-id'));
});

test('CORS allows listed origins and withholds the header from others', async () => {
  const allowed = await fetch(`${gatewayUrl}/health`, { headers: { origin: allowedOrigin } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), allowedOrigin);
  assert.match(allowed.headers.get('vary') ?? '', /Origin/);

  const denied = await fetch(`${gatewayUrl}/health`, { headers: { origin: 'https://evil.test' } });
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('CORS preflight succeeds for allowed origins and is not granted to others', async () => {
  const allowed = await fetch(`${gatewayUrl}/api/v1/auth/me`, {
    method: 'OPTIONS',
    headers: {
      origin: allowedOrigin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    },
  });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), allowedOrigin);
  assert.match(allowed.headers.get('access-control-allow-methods') ?? '', /POST/);
  assert.match(allowed.headers.get('access-control-allow-headers') ?? '', /authorization/);

  const denied = await fetch(`${gatewayUrl}/api/v1/auth/me`, {
    method: 'OPTIONS',
    headers: { origin: 'https://evil.test', 'access-control-request-method': 'POST' },
  });
  assert.equal(denied.status, 204);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('gateway-generated errors use application/problem+json', async () => {
  const notFound = await fetch(`${gatewayUrl}/no-such-route`);
  assert.equal(notFound.status, 404);
  assert.match(notFound.headers.get('content-type') ?? '', /^application\/problem\+json/);
  const notFoundBody = await notFound.json();
  assert.equal(notFoundBody.code, 'NOT_FOUND');
  assert.ok(notFoundBody.traceId);

  const unauthenticated = await fetch(`${gatewayUrl}/api/v1/auth/me`);
  assert.equal(unauthenticated.status, 401);
  assert.match(unauthenticated.headers.get('content-type') ?? '', /^application\/problem\+json/);
  assert.equal((await unauthenticated.json()).code, 'UNAUTHENTICATED');
  assert.equal(unauthenticated.headers.get('www-authenticate'), 'Bearer');
});

test('proxied requests strip spoofed identity/internal headers but keep correlation id', async () => {
  const response = await fetch(`${gatewayUrl}/api/v1/provider/doctors`, {
    headers: {
      'x-user-id': 'spoofed-user',
      'x-identity-service-token': 'spoofed-token',
      'x-internal-secret': 'spoofed',
      'x-correlation-id': 'corr-hardening-1',
    },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.seenXUserId, null);
  assert.equal(body.data.seenXIdentityServiceToken, null);
  assert.equal(body.data.seenXInternal, null);
  assert.equal(body.data.seenCorrelationId, 'corr-hardening-1');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
});

test('stricter auth rate limit returns 429 problem+json with X-RateLimit headers', async () => {
  const login = () => fetch(`${gatewayUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@example.test', password: 'not-real' }),
  });

  const first = await login();
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('x-ratelimit-limit'), '2');
  assert.equal((await login()).status, 200);

  const limited = await login();
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get('content-type') ?? '', /^application\/problem\+json/);
  assert.equal((await limited.json()).code, 'RATE_LIMITED');
  assert.equal(limited.headers.get('x-ratelimit-limit'), '2');
  assert.equal(limited.headers.get('x-ratelimit-remaining'), '0');
  assert.ok(Number(limited.headers.get('x-ratelimit-reset')) > 0);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
});
