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
          algorithms: ['RS256', 'ES256'], issuer: this.config.jwt.issuer, audience: this.config.jwt.audience,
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
      permissions: stringClaimArray(payload.permissions ?? payload.perms),
      dataScopes: stringClaimArray(payload.dataScopes ?? payload.scopes),
      patientId:
        typeof payload.patientId === 'string' && UUID_PATTERN.test(payload.patientId) ? payload.patientId : undefined,
      doctorId:
        typeof payload.doctorId === 'string' && UUID_PATTERN.test(payload.doctorId) ? payload.doctorId : undefined,
      doctorIds: stringClaimArray(payload.doctorIds ?? (typeof payload.doctorId === 'string' ? [payload.doctorId] : []))
        .filter((doctorId) => UUID_PATTERN.test(doctorId)),
      branchIds: Array.isArray(payload.branchIds)
        ? payload.branchIds.filter((b): b is string => typeof b === 'string' && UUID_PATTERN.test(b))
        : [],
    };
    return true;
  }
}

function stringClaimArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
