import { HttpStatus } from '@nestjs/common';
import { createPublicKey, JsonWebKey, KeyObject } from 'crypto';
import * as jwt from 'jsonwebtoken';
import { ProblemException } from './problem-details';

export interface JwksKey {
  key: KeyObject;
  alg: 'RS256' | 'ES256'; // The only algorithm a token signed under this kid may use.
}

/**
 * Verifies tokens signed by Identity (RS256) with keys fetched from JWT_JWKS_URL.
 * Mirrors scheduling-service JwksKeysService (#206): known kids are served from
 * memory; an unknown kid refetches the set at most once per refresh interval,
 * which also picks up key rotation. Module-level cache is shared by every
 * JwtAuthGuard instance (guards here are env-based, no DI config).
 */
const state: { keys: Map<string, JwksKey>; fetchedAt: number; inflight?: Promise<void> } = {
  keys: new Map(),
  fetchedAt: 0,
};

export async function verifyTokenWithJwks(
  token: string,
  issuer: string,
  audience: string,
): Promise<jwt.JwtPayload> {
  const url = process.env.JWT_JWKS_URL?.trim();
  if (!url) {
    throw new ProblemException(
      HttpStatus.SERVICE_UNAVAILABLE,
      'AUTH_KEYS_UNAVAILABLE',
      'Chưa cấu hình JWT_JWKS_URL cho chế độ xác thực JWKS.',
    );
  }
  const kid = jwt.decode(token, { complete: true })?.header.kid;
  const found = kid ? await findKey(kid, url) : undefined;
  if (!found) {
    throw new Error('Unknown signing kid');
  }
  return jwt.verify(token, found.key, {
    algorithms: [found.alg],
    issuer,
    audience,
  }) as jwt.JwtPayload;
}

async function findKey(kid: string, url: string): Promise<JwksKey | undefined> {
  const known = state.keys.get(kid);
  if (known) return known;
  const refreshIntervalMs = positiveIntEnv('JWT_JWKS_REFRESH_INTERVAL_MS', 60_000);
  if (!state.inflight && Date.now() - state.fetchedAt >= refreshIntervalMs) {
    state.inflight = refresh(url).finally(() => (state.inflight = undefined));
  }
  if (state.inflight) await state.inflight;
  return state.keys.get(kid);
}

async function refresh(url: string): Promise<void> {
  state.fetchedAt = Date.now();
  const timeoutMs = positiveIntEnv('JWT_JWKS_TIMEOUT_MS', 2_000);
  const keys = new Map<string, JwksKey>();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) throw new Error('response has no "keys" array');
    for (const jwk of body.keys as (JsonWebKey & { kid?: unknown; alg?: unknown; use?: unknown })[]) {
      const alg = signingAlg(jwk);
      if (typeof jwk.kid !== 'string' || !alg || (jwk.use !== undefined && jwk.use !== 'sig')) continue;
      keys.set(jwk.kid, { key: createPublicKey({ key: jwk, format: 'jwk' }), alg });
    }
  } catch (err) {
    throw new ProblemException(
      HttpStatus.SERVICE_UNAVAILABLE,
      'AUTH_KEYS_UNAVAILABLE',
      'Không lấy được khoá xác thực từ Identity.',
    );
  }
  state.keys = keys;
}

/** RS256 for RSA keys, ES256 for P-256 keys; an explicit `alg` must agree. Anything else is not accepted. */
function signingAlg(jwk: JsonWebKey & { alg?: unknown }): JwksKey['alg'] | undefined {
  const fromType = jwk.kty === 'RSA' ? 'RS256' : jwk.kty === 'EC' && jwk.crv === 'P-256' ? 'ES256' : undefined;
  return jwk.alg === undefined || jwk.alg === fromType ? fromType : undefined;
}

function positiveIntEnv(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}
