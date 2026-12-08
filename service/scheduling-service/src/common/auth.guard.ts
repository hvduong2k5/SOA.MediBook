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
 * JWKS mode accepts only RS256/ES256 keys published under the token's `kid`; HS256 is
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
        ? payload.branchIds.filter((branchId): branchId is string => typeof branchId === 'string' && UUID_PATTERN.test(branchId))
        : [],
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

function stringClaimArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
