import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import type { createRemoteJWKSet, JWTPayload } from 'jose';
import { APP_CONFIG, AppConfig } from '../config';
import { ProblemException } from './problem-details';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type JoseModule = typeof import('jose');
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<JoseModule>;
let joseModule: Promise<JoseModule> | undefined;

function loadJose(): Promise<JoseModule> {
  joseModule ??= importEsm('jose');
  return joseModule;
}

export interface Principal {
  userId: string;
  roles: string[];
  permissions: string[];
  dataScopes?: string[];
  /** SELF scope: the patient linked to this account (claim `patientId`). */
  patientId?: string;
  /** ASSIGNED scope: the doctor linked to this account (claim `doctorId`). */
  doctorId?: string;
  doctorIds?: string[];
  /** BRANCH scope: branches granted to this account (claim `branchIds`). */
  branchIds: string[];
  grants?: Array<{ permission: string; scope: string; branchIds?: string[]; doctorIds?: string[] }>;
}

export interface AuthenticatedRequest {
  principal?: Principal;
  traceId?: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Verifies the Bearer JWT issued by Identity & Access Service and attaches `req.principal`.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private remoteKeys?: ReturnType<typeof createRemoteJWKSet>;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers['authorization'];
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new ProblemException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Thiếu hoặc sai định dạng Bearer token.');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new ProblemException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Bearer token rỗng.');
    }

    let payload: JWTPayload;
    try {
      if (process.env.NODE_ENV === 'test' && this.config.jwt.signingKey) {
        payload = jwt.verify(token, this.config.jwt.signingKey, {
          algorithms: ['HS256'], issuer: this.config.jwt.issuer, audience: this.config.jwt.audience,
        }) as jwt.JwtPayload;
      } else {
        const { createRemoteJWKSet, jwtVerify } = await loadJose();
        const jwksUrl = process.env.JWT_JWKS_URL ?? 'http://localhost:8081/.well-known/jwks.json';
        if (process.env.NODE_ENV === 'production' && new URL(jwksUrl).protocol !== 'https:') throw new Error('JWKS must use HTTPS');
        this.remoteKeys ??= createRemoteJWKSet(new URL(jwksUrl), { timeoutDuration: 2_000, cooldownDuration: 5_000, cacheMaxAge: 300_000 });
        const verified = await jwtVerify(token, this.remoteKeys, {
          algorithms: ['RS256'], issuer: this.config.jwt.issuer, audience: this.config.jwt.audience,
        });
        payload = verified.payload;
      }
    } catch {
      throw new ProblemException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_OR_EXPIRED_TOKEN',
        'Token không hợp lệ hoặc đã hết hạn.',
      );
    }

    // Identity user IDs are UUIDs; audit rows store the actor as UUID.
    if (typeof payload.sub !== 'string' || !UUID_PATTERN.test(payload.sub)) {
      throw new ProblemException(HttpStatus.UNAUTHORIZED, 'INVALID_TOKEN_SUBJECT', 'Token thiếu định danh người dùng.');
    }

    req.principal = {
      userId: payload.sub,
      roles: Array.isArray(payload.roles) ? payload.roles.map(String) : [],
      grants: parseGrants(payload.grants),
      permissions: [...new Set(parseGrants(payload.grants).map((g) => g.permission))],
      dataScopes: [...new Set(parseGrants(payload.grants).map((g) => g.scope))],
      patientId: typeof payload.patientId === 'string' && UUID_PATTERN.test(payload.patientId) ? payload.patientId : undefined,
      doctorId: typeof payload.doctorId === 'string' && UUID_PATTERN.test(payload.doctorId) ? payload.doctorId : undefined,
      doctorIds: [...new Set(parseGrants(payload.grants).flatMap((g) => g.doctorIds ?? []))],
      branchIds: [...new Set(parseGrants(payload.grants).flatMap((g) => g.branchIds ?? []))],
    };
    return true;
  }
}

function stringClaimArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function parseGrants(value: unknown): NonNullable<Principal['grants']> {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is NonNullable<Principal['grants']>[number] =>
    typeof entry === 'object' && entry !== null && typeof (entry as { permission?: unknown }).permission === 'string' &&
    ['SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL'].includes(String((entry as { scope?: unknown }).scope)))
    .map((g) => ({ permission: g.permission, scope: g.scope, branchIds: Array.isArray(g.branchIds) ? g.branchIds.filter((id) => typeof id === 'string') : [], doctorIds: Array.isArray(g.doctorIds) ? g.doctorIds.filter((id) => typeof id === 'string') : [] }));
}
