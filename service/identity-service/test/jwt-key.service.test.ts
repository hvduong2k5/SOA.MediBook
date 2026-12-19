import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { JwtKeyService } from '../src/auth/jwt-key.service';

test('withholds patient SELF permission until the local projection has a patientId', async () => {
  const keys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const values: Record<string, string> = {
    JWT_KEY_ID: 'test-key',
    JWT_ISSUER: 'https://identity.test',
    JWT_AUDIENCE: 'medibook-test',
    JWT_SIGNING_PRIVATE_KEY: keys.privateKey,
    JWT_SIGNING_PUBLIC_KEY: keys.publicKey,
    JWT_PREVIOUS_PUBLIC_KEYS_JSON: '[]',
    JWT_ACCESS_TOKEN_TTL: '5m',
  };
  const config = { get: (key: string) => values[key] } as ConfigService;
  const service = new JwtKeyService(config);
  const token = await service.issueAccessToken({
    userId: '44444444-4444-4444-8444-444444444444',
    sessionId: '55555555-5555-4555-8555-555555555555',
    roles: ['PATIENT'],
    permissions: ['patient.read.self'],
    dataScopes: ['SELF'],
    branchIds: [],
    grants: [{ permission: 'patient.read.self', scope: 'SELF' }],
  });

  const claims = await service.verifyAccessToken(token);
  assert.equal(claims.sub, '44444444-4444-4444-8444-444444444444');
  assert.equal(claims.patientId, undefined);
  assert.deepEqual(claims.roles, ['PATIENT']);
  assert.deepEqual(claims.permissions, []);
  assert.deepEqual(claims.grants, []);
  assert.deepEqual(claims.scopes, []);
});

test('keeps patient SELF permission when a local patientId is available', async () => {
  const keys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const values: Record<string, string> = {
    JWT_KEY_ID: 'test-key',
    JWT_ISSUER: 'https://identity.test',
    JWT_AUDIENCE: 'medibook-test',
    JWT_SIGNING_PRIVATE_KEY: keys.privateKey,
    JWT_SIGNING_PUBLIC_KEY: keys.publicKey,
    JWT_PREVIOUS_PUBLIC_KEYS_JSON: '[]',
  };
  const service = new JwtKeyService({ get: (key: string) => values[key] } as ConfigService);
  const token = await service.issueAccessToken({
    userId: '44444444-4444-4444-8444-444444444444',
    sessionId: '55555555-5555-4555-8555-555555555555',
    patientId: '33333333-3333-4333-8333-333333333333',
    roles: ['PATIENT'],
    permissions: ['patient.read.self'],
    dataScopes: ['SELF'],
    branchIds: [],
    grants: [{ permission: 'patient.read.self', scope: 'SELF' }],
  });

  const claims = await service.verifyAccessToken(token);
  assert.equal(claims.patientId, '33333333-3333-4333-8333-333333333333');
  assert.deepEqual(claims.permissions, ['patient.read.self']);
});
