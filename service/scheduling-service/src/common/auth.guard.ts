import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { APP_CONFIG, AppConfig } from '../config';
import { JwksKeysService } from './jwks-keys.service';
import { ProblemException } from './problem-details';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Principal {
  userId: string;
  roles: string[];
  permissions: string[];
  grants?: Array<{ permission: string; scope: 'SELF' | 'ASSIGNED' | 'BRANCH' | 'GLOBAL'; branchIds?: string[]; doctorIds?: string[] }>;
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
 * JWKS mode accepts only RS256 keys published under the token's `kid`; HS256 is
 * available only when explicitly selected by configuration (dev and tests).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly jwksKeys: JwksKeysService,
  ) {}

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

    const payload = await this.verify(token);

    // Identity user IDs are UUIDs; audit rows store the actor as UUID.
    if (typeof payload.sub !== 'string' || !UUID_PATTERN.test(payload.sub)) {
      throw new ProblemException(HttpStatus.UNAUTHORIZED, 'INVALID_TOKEN_SUBJECT', 'Token thiếu định danh người dùng.');
    }

    const grants = parseGrants(payload.grants);
    const doctorIds = [...new Set(grants.flatMap((grant) => grant.doctorIds ?? []))];
    req.principal = {
      userId: payload.sub,
      roles: Array.isArray(payload.roles) ? payload.roles.map(String) : [],
      grants,
      permissions: [...new Set(grants.map((grant) => grant.permission))],
      dataScopes: [...new Set(grants.map((grant) => grant.scope))],
      patientId:
        typeof payload.patientId === 'string' && UUID_PATTERN.test(payload.patientId) ? payload.patientId : undefined,
      doctorId: doctorIds.length === 1 ? doctorIds[0] : undefined,
      doctorIds,
      branchIds: [...new Set(grants.flatMap((grant) => grant.branchIds ?? []))],
    };
    return true;
  }

  private async verify(token: string): Promise<jwt.JwtPayload> {
    const cfg = this.config.jwt;
    let key: jwt.Secret | jwt.PublicKey;
    let algorithm: jwt.Algorithm;

    if (cfg.verification === 'hs256') {
      key = cfg.signingKey;
      algorithm = 'HS256';
    } else {
      if (process.env.NODE_ENV === 'production' && new URL(cfg.jwksUrl).protocol !== 'https:') {
        throw new ProblemException(HttpStatus.SERVICE_UNAVAILABLE, 'AUTH_KEYS_UNAVAILABLE', 'JWKS phải dùng HTTPS trong production.');
      }

      const kid = jwt.decode(token, { complete: true })?.header.kid;
      const found = typeof kid === 'string' ? await this.jwksKeys.find(kid) : undefined;
      if (!found) throw invalidToken();
      key = found.key;
      algorithm = found.alg;
    }

    try {
      return jwt.verify(token, key, {
        algorithms: [algorithm],
        issuer: cfg.issuer,
        audience: cfg.audience,
      }) as jwt.JwtPayload;
    } catch {
      throw invalidToken();
    }
  }
}

function invalidToken(): ProblemException {
  return new ProblemException(HttpStatus.UNAUTHORIZED, 'INVALID_OR_EXPIRED_TOKEN', 'Token không hợp lệ hoặc đã hết hạn.');
}

function parseGrants(value: unknown): NonNullable<Principal['grants']> {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    .filter((grant) => typeof grant.permission === 'string' && ['SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL'].includes(String(grant.scope)))
    .map((grant) => ({ permission: grant.permission as string, scope: grant.scope as 'SELF' | 'ASSIGNED' | 'BRANCH' | 'GLOBAL',
      doctorIds: Array.isArray(grant.doctorIds) ? grant.doctorIds.filter((id): id is string => typeof id === 'string' && UUID_PATTERN.test(id)) : [],
      branchIds: Array.isArray(grant.branchIds) ? grant.branchIds.filter((id): id is string => typeof id === 'string' && UUID_PATTERN.test(id)) : [] }));
}
