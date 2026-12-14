import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { NestFactory } from '@nestjs/core';
import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { exportPKCS8, exportSPKI, generateKeyPair, SignJWT, decodeJwt } from 'jose';
import amqp, { type ConfirmChannel, type ChannelModel } from 'amqplib';
import { Client, Pool } from 'pg';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { validationExceptionFactory } from '../src/common/validation';
import { IDENTITY_DB } from '../src/auth/auth.types';

const databaseUrl = process.env.IDENTITY_DB_URL;
const rabbitUrl = process.env.IDENTITY_RABBITMQ_URL;
const repositoryRoot = resolve(__dirname, '../../..');
const gatewayDirectory = resolve(repositoryRoot, 'service/api-gateway');
const gatewayBundle = resolve(gatewayDirectory, 'dist/main.js');

interface JsonResponse {
  status: number;
  headers: Headers;
  body: Record<string, any>;
}

test('real Identity auth operations work through Gateway against a Consumer contract stub', {
  skip: !databaseUrl || !rabbitUrl || !existsSync(gatewayBundle),
  timeout: 60_000,
}, async () => {
  const schema = `identity_gateway_${randomUUID().replaceAll('-', '')}`;
  const setup = new Client({ connectionString: databaseUrl });
  let setupConnected = false;
  const { privateKey, publicKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
  const issuer = 'https://identity.gateway.integration.test';
  const audience = 'medibook-gateway-test';
  const introspectionToken = randomUUID();
  const consumerAttempts = new Map<string, number>();
  const consumerProfiles = new Map<string, { patientId: string; userId: string }>();
  let consumerUnavailable = false;
  let identityApp: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  let identityPool: Pool | undefined;
  let gateway: ChildProcess | undefined;
  let eventConnection: ChannelModel | undefined;
  let eventPublisher: ConfirmChannel | undefined;
  let consumerServer: Server | undefined;
  const originalEnvironment = new Map<string, string | undefined>();
  const environmentKeys = [
    'IDENTITY_DB_URL', 'IDENTITY_RABBITMQ_ENABLED', 'JWT_KEY_ID', 'JWT_ISSUER', 'JWT_AUDIENCE',
    'JWT_ACCESS_TOKEN_TTL', 'JWT_REFRESH_TOKEN_TTL', 'JWT_SIGNING_PRIVATE_KEY', 'JWT_SIGNING_PUBLIC_KEY',
    'IDENTITY_INTROSPECTION_TOKEN', 'CONSUMER_SERVICE_URL', 'IDENTITY_CONSUMER_SERVICE_TOKEN',
    'IDEMPOTENCY_ENCRYPTION_KEY', 'IDEMPOTENCY_ENCRYPTION_KEY_VERSION',
    'IDENTITY_RABBITMQ_URL', 'IDENTITY_RABBITMQ_PREFETCH',
  ];

  for (const key of environmentKeys) originalEnvironment.set(key, process.env[key]);

  try {
    await setup.connect();
    setupConnected = true;
    await setup.query(`CREATE SCHEMA "${schema}"`);
    await setup.query(`SET search_path TO "${schema}", public`);
    await setup.query(await readFile(resolve(__dirname, '../identity_access.sql'), 'utf8'));
    for (const migration of ['001_complete_identity_schema.sql', '002_assigned_scope_ids.sql', '003_patient_profile_identity.sql', '004_processed_events.sql']) {
      await setup.query(await readFile(resolve(__dirname, `../migrations/${migration}`), 'utf8'));
    }
    await setup.query(await readFile(resolve(__dirname, '../seeds/identity_roles_permissions.sql'), 'utf8'));

    eventConnection = await amqp.connect(rabbitUrl!);
    eventPublisher = await eventConnection.createConfirmChannel();
    await eventPublisher.assertExchange('clinic.events', 'topic', { durable: true });

    consumerServer = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const idempotencyKey = String(request.headers['idempotency-key'] ?? 'missing');
      consumerAttempts.set(idempotencyKey, (consumerAttempts.get(idempotencyKey) ?? 0) + 1);
      if (consumerUnavailable) {
        response.writeHead(503, { 'content-type': 'application/problem+json' });
        response.end(JSON.stringify({ code: 'CONSUMER_UNAVAILABLE' }));
        return;
      }
      const requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { userId: string };
      if (!consumerProfiles.has(idempotencyKey)) {
        consumerProfiles.set(idempotencyKey, { patientId: randomUUID(), userId: requestBody.userId });
      }
      const profile = consumerProfiles.get(idempotencyKey)!;
      const occurredAt = new Date().toISOString();
      const eventId = randomUUID();
      const correlationId = String(request.headers['x-correlation-id'] ?? randomUUID());
      const event = {
        eventId,
        eventType: 'consumer.patient.profile.created.v1',
        eventVersion: 1,
        occurredAt,
        producer: 'CONSUMER_SERVICE',
        correlationId,
        aggregateId: profile.patientId,
        aggregateVersion: 1,
        data: {
          patientId: profile.patientId,
          userId: profile.userId,
          profileCreatedAt: occurredAt,
          profileStatus: 'ACTIVE',
        },
      };
      eventPublisher!.publish('clinic.events', event.eventType, Buffer.from(JSON.stringify(event)), {
        persistent: true,
        contentType: 'application/json',
        messageId: eventId,
        correlationId,
        headers: { 'x-event-id': eventId, 'x-correlation-id': correlationId },
      });
      await eventPublisher!.waitForConfirms();
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: { patientId: profile.patientId } }));
    });
    const consumerPort = await listen(consumerServer);

    const schemaUrl = new URL(databaseUrl!);
    schemaUrl.searchParams.set('options', `-c search_path=${schema},public`);
    const keyId = 'identity-gateway-test-key';
    Object.assign(process.env, {
      IDENTITY_DB_URL: schemaUrl.toString(),
      IDENTITY_RABBITMQ_ENABLED: 'true',
      IDENTITY_RABBITMQ_URL: rabbitUrl!,
      IDENTITY_RABBITMQ_PREFETCH: '1',
      JWT_KEY_ID: keyId,
      JWT_ISSUER: issuer,
      JWT_AUDIENCE: audience,
      JWT_ACCESS_TOKEN_TTL: '15m',
      JWT_REFRESH_TOKEN_TTL: '30d',
      JWT_SIGNING_PRIVATE_KEY: await exportPKCS8(privateKey),
      JWT_SIGNING_PUBLIC_KEY: await exportSPKI(publicKey),
      IDENTITY_INTROSPECTION_TOKEN: introspectionToken,
      CONSUMER_SERVICE_URL: `http://127.0.0.1:${consumerPort}`,
      IDENTITY_CONSUMER_SERVICE_TOKEN: 'gateway-test-consumer-token',
      IDEMPOTENCY_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
      IDEMPOTENCY_ENCRYPTION_KEY_VERSION: 'gateway-test-v1',
    });

    identityApp = await NestFactory.create(AppModule, { logger: false });
    identityApp.setGlobalPrefix('api/v1', {
      exclude: [{ path: '.well-known/jwks.json', method: RequestMethod.GET }],
    });
    identityApp.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, exceptionFactory: validationExceptionFactory }));
    identityApp.useGlobalFilters(new ProblemDetailsFilter());
    await identityApp.listen(0, '127.0.0.1');
    const identityPort = (identityApp.getHttpServer().address() as AddressInfo).port;
    identityPool = identityApp.get(IDENTITY_DB) as Pool;
    await waitForIdentityQueue(eventConnection!, 'q.identity.patient-profile-created');

    const gatewayPort = await findAvailablePort();
    gateway = spawn(process.execPath, [gatewayBundle], {
      cwd: gatewayDirectory,
      stdio: 'ignore',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        GATEWAY_PORT: String(gatewayPort),
        GATEWAY_RATE_LIMIT_MAX_REQUESTS: '200',
        // Auth bucket rieng cua gateway cung phai nang nhu general bucket, neu khong cac login/refresh hop le trong test se cham tran 10/phut mac dinh.
        GATEWAY_AUTH_RATE_LIMIT_MAX_REQUESTS: '200',
        GATEWAY_AUTH_RATE_LIMIT_WINDOW_MS: '60000',
        JWT_ISSUER: issuer,
        JWT_AUDIENCE: audience,
        JWT_JWKS_URL: `http://127.0.0.1:${identityPort}/.well-known/jwks.json`,
        IDENTITY_SERVICE_URL: `http://127.0.0.1:${identityPort}`,
        IDENTITY_INTROSPECTION_TOKEN: introspectionToken,
      },
    });
    const gatewayUrl = `http://127.0.0.1:${gatewayPort}`;
    await waitForGateway(gateway, gatewayUrl);

    const jwks = await sendJson(gatewayUrl, 'GET', '/.well-known/jwks.json');
    assert.equal(jwks.status, 200);
    assert.equal(jwks.body.keys[0].kid, keyId);

    const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
    const password = 'A-strong-gateway-passphrase-1';
    const replacementPassword = 'A-new-gateway-passphrase-2';
    const registration = {
      username: `gateway_${suffix}`,
      email: `gateway_${suffix}@example.test`,
      password,
      firstName: 'Gateway',
      lastName: 'Patient',
    };

    const missingIdempotency = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/register', registration);
    assert.equal(missingIdempotency.status, 400);
    assert.equal(consumerAttempts.size, 0);

    consumerUnavailable = true;
    const failedRegistration = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/register', registration, undefined, {
      'idempotency-key': 'gateway-retry-registration',
    });
    assert.equal(failedRegistration.status, 503);
    assert.equal(failedRegistration.headers.get('retry-after'), '5');
    assert.equal(failedRegistration.body.code, 'CONSUMER_UNAVAILABLE');
    assert.equal(consumerAttempts.get('gateway-retry-registration'), 2);

    const pendingLogin = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: registration.email, password,
    });
    assert.equal(pendingLogin.status, 401);

    consumerUnavailable = false;
    const registered = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/register', registration, undefined, {
      'idempotency-key': 'gateway-retry-registration',
    });
    assert.equal(registered.status, 201);
    assert.equal(registered.body.data.user.status, 'ACTIVE');
    assert.equal(consumerAttempts.get('gateway-retry-registration'), 3);
    assert.equal(consumerProfiles.size, 1, 'the Consumer idempotency key creates one profile across registration retries');
    assert.ok(registered.body.data.accessToken);
    assert.ok(registered.body.data.refreshToken);
    const registeredPatientId = consumerProfiles.get('gateway-retry-registration')!.patientId;

    const changedReplay = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/register', {
      ...registration, email: `different-${registration.email}`,
    }, undefined, { 'idempotency-key': 'gateway-retry-registration' });
    assert.equal(changedReplay.status, 409);
    assert.equal(changedReplay.body.code, 'IDEMPOTENCY_KEY_REUSED');

    const initialAccessToken = registered.body.data.accessToken as string;
    const currentAccount = await waitForPatientMapping(gatewayUrl, initialAccessToken, registeredPatientId);
    assert.equal(currentAccount.status, 200);
    assert.equal(currentAccount.body.data.userId, registered.body.data.user.userId);
    assert.equal(currentAccount.body.data.patientId, registeredPatientId, 'Identity links the profile from the Consumer event');

    const unauthenticatedMe = await sendJson(gatewayUrl, 'GET', '/api/v1/auth/me');
    assert.equal(unauthenticatedMe.status, 401);

    const sessionId = String(decodeJwt(initialAccessToken).sid);
    const noPermissionToken = await new SignJWT({ sid: sessionId, roles: [], permissions: [], scopes: [], grants: [] })
      .setProtectedHeader({ alg: 'RS256', kid: keyId, typ: 'JWT' })
      .setIssuer(issuer).setAudience(audience).setSubject(String(registered.body.data.user.userId))
      .setIssuedAt().setExpirationTime('5m').setJti(randomUUID()).sign(privateKey);
    const forbiddenMe = await sendJson(gatewayUrl, 'GET', '/api/v1/auth/me', undefined, noPermissionToken);
    assert.equal(forbiddenMe.status, 403);

    consumerUnavailable = true;
    const consumerCallCount = consumerAttempts.get('gateway-retry-registration');
    const wrongPassword = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: registration.email, password: 'not-the-password',
    });
    assert.equal(wrongPassword.status, 401);
    const login = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: registration.email, password,
    });
    assert.equal(login.status, 200, 'login uses Identity local data while Consumer is unavailable');
    assert.equal(consumerAttempts.get('gateway-retry-registration'), consumerCallCount);
    assert.equal(decodeJwt(login.body.data.accessToken).patientId, registeredPatientId);

    const unchangedPassword = await sendJson(gatewayUrl, 'PATCH', '/api/v1/auth/me/password', {
      currentPassword: password, newPassword: password,
    }, login.body.data.accessToken);
    assert.equal(unchangedPassword.status, 422);

    const secondSession = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: registration.email, password,
    });
    assert.equal(secondSession.status, 200);
    const changedPassword = await sendJson(gatewayUrl, 'PATCH', '/api/v1/auth/me/password', {
      currentPassword: password, newPassword: replacementPassword,
    }, login.body.data.accessToken);
    assert.equal(changedPassword.status, 200);
    assert.equal((await sendJson(gatewayUrl, 'GET', '/api/v1/auth/me', undefined, secondSession.body.data.accessToken)).status, 401);

    const oldPasswordLogin = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: registration.email, password,
    });
    assert.equal(oldPasswordLogin.status, 401);
    const newPasswordLogin = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: registration.email, password: replacementPassword,
    });
    assert.equal(newPasswordLogin.status, 200);

    const refreshToken = newPasswordLogin.body.data.refreshToken as string;
    const rotated = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/refresh', { refreshToken });
    assert.equal(rotated.status, 200);
    assert.notEqual(rotated.body.data.refreshToken, refreshToken);
    const reusedRefresh = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/refresh', { refreshToken });
    assert.equal(reusedRefresh.status, 401);
    assert.equal((await sendJson(gatewayUrl, 'GET', '/api/v1/auth/me', undefined, rotated.body.data.accessToken)).status, 401);

    const invalidRefresh = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/refresh', { refreshToken: 'invalid-refresh-token-value' });
    assert.equal(invalidRefresh.status, 401);

    const logoutLogin = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: registration.email, password: replacementPassword,
    });
    assert.equal(logoutLogin.status, 200);
    const firstLogout = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/logout', {
      refreshToken: logoutLogin.body.data.refreshToken,
    }, logoutLogin.body.data.accessToken);
    assert.equal(firstLogout.status, 200);
    const repeatedLogout = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/logout', {
      refreshToken: logoutLogin.body.data.refreshToken,
    }, logoutLogin.body.data.accessToken);
    assert.equal(repeatedLogout.status, 401, 'Identity rejects a repeated logout after revoking its session');
    assert.equal((await sendJson(gatewayUrl, 'GET', '/api/v1/auth/me', undefined, logoutLogin.body.data.accessToken)).status, 401);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const throttledLogin = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
        usernameOrContact: `unknown-${attempt}`, password: 'wrong-password',
      });
      assert.equal(throttledLogin.status, 401);
    }
    const rateLimitedLogin = await sendJson(gatewayUrl, 'POST', '/api/v1/auth/login', {
      usernameOrContact: 'unknown-final', password: 'wrong-password',
    });
    assert.equal(rateLimitedLogin.status, 429);
    assert.equal(rateLimitedLogin.headers.get('retry-after'), '60');
  } finally {
    gateway?.kill();
    if (gateway && gateway.exitCode === null) await Promise.race([once(gateway, 'exit'), delay(3_000)]);
    await identityApp?.close().catch(() => undefined);
    await identityPool?.end().catch(() => undefined);
    if (consumerServer?.listening) await new Promise<void>((done) => consumerServer!.close(() => done()));
    await eventPublisher?.close().catch(() => undefined);
    await eventConnection?.close().catch(() => undefined);
    if (setupConnected) {
      await setup.query('SET search_path TO public').catch(() => undefined);
      await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
      await setup.end().catch(() => undefined);
    }
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

async function sendJson(
  baseUrl: string,
  method: string,
  path: string,
  body?: Record<string, unknown>,
  token?: string,
  headers: Record<string, string> = {},
): Promise<JsonResponse> {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) as Record<string, any> : {} };
}

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

async function findAvailablePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

async function waitForGateway(child: ChildProcess, baseUrl: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Gateway exited before startup (code ${child.exitCode}).`);
    try {
      const response = await fetch(new URL('/health', baseUrl));
      if (response.ok) return;
    } catch { /* Gateway is still starting. */ }
    await delay(50);
  }
  child.kill();
  throw new Error('Gateway did not become healthy within five seconds.');
}

async function waitForIdentityQueue(connection: ChannelModel, queue: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const channel = await connection.createChannel();
    // A passive declare for a queue that is not ready closes this AMQP channel.
    // Handle the channel error so the expected 404 can be retried without
    // becoming an uncaught EventEmitter error that skips test cleanup.
    channel.on('error', () => undefined);
    try {
      await channel.checkQueue(queue);
      await channel.close();
      return;
    } catch {
      await delay(50);
    }
  }
  throw new Error(`Identity RabbitMQ queue ${queue} was not declared.`);
}

async function waitForPatientMapping(baseUrl: string, accessToken: string, patientId: string): Promise<JsonResponse> {
  let latest = await sendJson(baseUrl, 'GET', '/api/v1/auth/me', undefined, accessToken);
  for (let attempt = 0; attempt < 100 && latest.body.data?.patientId !== patientId; attempt += 1) {
    await delay(50);
    latest = await sendJson(baseUrl, 'GET', '/api/v1/auth/me', undefined, accessToken);
  }
  return latest;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((done) => setTimeout(done, milliseconds));
}
