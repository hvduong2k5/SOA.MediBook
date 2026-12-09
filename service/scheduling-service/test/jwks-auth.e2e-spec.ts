/*
 * E2E tests for issue #206: Bearer tokens verified with Identity's RS256-only JWKS, jwt.verification = "jwks".
 * A local HTTP server plays the JWKS endpoint. Run ONLY against an empty, disposable database (see helpers.ts).
 */
import { generateKeyPairSync, KeyObject, randomUUID } from 'crypto';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { startApp, TestContext } from './helpers';

interface SigningKey {
  kid: string;
  alg: 'RS256' | 'ES256';
  privateKey: KeyObject;
  publicKey: KeyObject;
}

const rsaKey = (kid: string): SigningKey => ({ kid, alg: 'RS256', ...generateKeyPairSync('rsa', { modulusLength: 2048 }) });
const ecKey = (kid: string): SigningKey => ({ kid, alg: 'ES256', ...generateKeyPairSync('ec', { namedCurve: 'P-256' }) });

/** Serves { keys } at /jwks; `published` and `status` can change between requests. */
class JwksServer {
  published: SigningKey[] = [];
  status = 200;
  extraKeys: object[] = []; // raw JWK entries served as-is
  hits = 0;
  private server?: Server;

  async start(): Promise<string> {
    this.server = createServer((_req, res) => {
      this.hits++;
      const keys = [
        ...this.published.map((k) => ({ ...k.publicKey.export({ format: 'jwk' }), kid: k.kid, alg: k.alg, use: 'sig' })),
        ...this.extraKeys,
      ];
      res.writeHead(this.status, { 'content-type': 'application/json' }).end(JSON.stringify({ keys }));
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/jwks`;
  }

  stop(): Promise<void> {
    return new Promise((r) => this.server!.close(() => r()));
  }
}

describe('JWT verification through JWKS (#206)', () => {
  const jwks = new JwksServer();
  const rsa = rsaKey('rsa-1');
  const ec = ecKey('ec-1');
  let ctx: TestContext;
  const REFRESH_MS = 300;

  const claims = {
    roles: ['ADMIN'],
    permissions: ['appointment.read.all'],
    grants: [{ permission: 'appointment.read.all', scope: 'GLOBAL' as const }],
  };
  const sign = (key: SigningKey, over: { kid?: string | null; audience?: string; privateKey?: KeyObject } = {}) =>
    jwt.sign({ sub: randomUUID(), ...claims }, over.privateKey ?? key.privateKey, {
      algorithm: key.alg,
      ...(over.kid === null ? {} : { keyid: over.kid ?? key.kid }),
      issuer: ctx.config.jwt.issuer,
      audience: over.audience ?? ctx.config.jwt.audience,
      expiresIn: '5m',
    });
  const list = (token: string) =>
    request(ctx.app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    jwks.published = [rsa, ec];
    const jwksUrl = await jwks.start();
    ctx = await startApp((c) => {
      c.jwt = {
        issuer: c.jwt.issuer,
        audience: c.jwt.audience,
        verification: 'jwks',
        jwksUrl,
        jwksTimeoutMs: 1000,
        jwksRefreshIntervalMs: REFRESH_MS,
      };
    });
  });
  afterAll(async () => {
    await ctx.app.close();
    await jwks.stop();
  });

  it('accepts a published RS256 key and rejects ES256, fetching the key set once', async () => {
    await list(sign(rsa)).expect(200);
    await list(sign(ec)).expect(401);
    await list(sign(rsa)).expect(200);
    expect(jwks.hits).toBe(1);
  });

  it('rejects an HS256 token signed with the public key (algorithm confusion) and a token without kid', async () => {
    const pem = rsa.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    const confused = jwt.sign({ sub: randomUUID(), ...claims }, pem, {
      algorithm: 'HS256',
      keyid: rsa.kid,
      issuer: ctx.config.jwt.issuer,
      audience: ctx.config.jwt.audience,
    });
    expect((await list(confused).expect(401)).body.code).toBe('INVALID_OR_EXPIRED_TOKEN');
    await list(sign(rsa, { kid: null })).expect(401);
  });

  it('rejects a token signed by another key under a published kid, and a wrong audience', async () => {
    await list(sign(rsa, { privateKey: rsaKey('x').privateKey })).expect(401);
    await list(sign(rsa, { audience: 'other-api' })).expect(401);
  });

  it('refetches the key set for an unknown kid at most once per refresh interval, then picks up a rotated key', async () => {
    await new Promise((r) => setTimeout(r, REFRESH_MS + 50));
    const rotated = rsaKey('rsa-2');
    const before = jwks.hits;
    await list(sign(rotated)).expect(401); // not published yet: one refetch, still unknown
    await list(sign(rotated)).expect(401); // inside the interval: no refetch
    expect(jwks.hits).toBe(before + 1);

    jwks.published = [rsa, ec, rotated];
    await new Promise((r) => setTimeout(r, REFRESH_MS + 50));
    await list(sign(rotated)).expect(200);
    expect(jwks.hits).toBe(before + 2);
  });

  it('answers 503 when the key set cannot be fetched for an unknown kid', async () => {
    await new Promise((r) => setTimeout(r, REFRESH_MS + 50));
    jwks.status = 500;
    try {
      const res = await list(sign(rsaKey('rsa-3'))).expect(503);
      expect(res.body.code).toBe('AUTH_KEYS_UNAVAILABLE');
      await list(sign(rsa)).expect(200); // keys already known keep working
    } finally {
      jwks.status = 200;
    }
  });

  it('answers 503 when the key set holds a malformed key, and keeps the keys it had', async () => {
    await new Promise((r) => setTimeout(r, REFRESH_MS + 50));
    jwks.extraKeys = [{ kty: 'RSA', kid: 'broken', n: 'AQAB' }];
    try {
      expect((await list(sign(rsaKey('rsa-4'))).expect(503)).body.code).toBe('AUTH_KEYS_UNAVAILABLE');
      await list(sign(rsa)).expect(200);
    } finally {
      jwks.extraKeys = [];
    }
  });
});
