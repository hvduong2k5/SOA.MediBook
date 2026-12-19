import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { createPublicKey, JsonWebKey, KeyObject } from 'crypto';
import { APP_CONFIG, AppConfig } from '../config';
import { ProblemException } from './problem-details';

export interface JwksKey {
  key: KeyObject;
  alg: 'RS256' | 'ES256'; // The only algorithm a token signed under this kid may use.
}

/**
 * Public signing keys of Identity, fetched from jwt.jwksUrl (#206). Shared by every JwtAuthGuard instance.
 * Known kids are served from memory; an unknown kid refetches the set at most once per jwksRefreshIntervalMs,
 * which also picks up key rotation and drops keys Identity no longer publishes.
 */
@Injectable()
export class JwksKeysService {
  private readonly logger = new Logger(JwksKeysService.name);
  private keys = new Map<string, JwksKey>();
  private fetchedAt = 0;
  private inflight?: Promise<void>;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Undefined when the kid is not published; ProblemException 503 when the key set cannot be fetched. */
  async find(kid: string): Promise<JwksKey | undefined> {
    const known = this.keys.get(kid);
    if (known) return known;
    const jwt = this.config.jwt;
    if (jwt.verification !== 'jwks') return undefined;
    if (!this.inflight && Date.now() - this.fetchedAt >= jwt.jwksRefreshIntervalMs) {
      this.inflight = this.refresh(jwt.jwksUrl, jwt.jwksTimeoutMs).finally(() => (this.inflight = undefined));
    }
    if (this.inflight) await this.inflight;
    return this.keys.get(kid);
  }

  private async refresh(url: string, timeoutMs: number): Promise<void> {
    this.fetchedAt = Date.now();
    const keys = new Map<string, JwksKey>();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { keys?: unknown };
      if (!Array.isArray(body.keys)) throw new Error('response has no "keys" array');
      for (const jwk of body.keys as (JsonWebKey & { kid?: unknown; alg?: unknown; use?: unknown })[]) {
        const alg = signingAlg(jwk);
        if (typeof jwk.kid !== 'string' || !alg || (jwk.use !== undefined && jwk.use !== 'sig')) continue;
        keys.set(jwk.kid, { key: createPublicKey({ key: jwk, format: 'jwk' }), alg }); // throws on a malformed key
      }
    } catch (err) {
      this.logger.warn(`Cannot fetch JWKS from ${url}: ${(err as Error).message}`);
      throw new ProblemException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'AUTH_KEYS_UNAVAILABLE',
        'Không lấy được khoá xác thực từ Identity.',
      );
    }
    this.keys = keys;
  }
}

/** RS256 for RSA keys, ES256 for P-256 keys; an explicit `alg` must agree. Anything else is not accepted. */
function signingAlg(jwk: JsonWebKey & { alg?: unknown }): JwksKey['alg'] | undefined {
  const fromType = jwk.kty === 'RSA' ? 'RS256' : jwk.kty === 'EC' && jwk.crv === 'P-256' ? 'ES256' : undefined;
  return jwk.alg === undefined || jwk.alg === fromType ? fromType : undefined;
}
