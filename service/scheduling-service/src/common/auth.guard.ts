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
  /** SELF scope: the patient linked to this account (claim `patientId`). */
  patientId?: string;
  /** ASSIGNED scope: the doctor linked to this account (claim `doctorId`). */
  doctorId?: string;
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
 * jwt.verification "jwks": RS256/ES256 with the key published under the token's `kid` (#206);
 * "hs256": the shared JWT_SIGNING_KEY (dev and tests). The two modes never accept each other's tokens.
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
      permissions: Array.isArray(payload.permissions) ? payload.permissions.map(String) : [],
      patientId:
        typeof payload.patientId === 'string' && UUID_PATTERN.test(payload.patientId) ? payload.patientId : undefined,
      doctorId:
        typeof payload.doctorId === 'string' && UUID_PATTERN.test(payload.doctorId) ? payload.doctorId : undefined,
      branchIds: Array.isArray(payload.branchIds)
        ? payload.branchIds.filter((b): b is string => typeof b === 'string' && UUID_PATTERN.test(b))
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
      const kid = jwt.decode(token, { complete: true })?.header.kid;
      const found = kid ? await this.jwksKeys.find(kid) : undefined;
      if (!found) throw invalidToken();
      key = found.key;
      algorithm = found.alg;
    }
    try {
      return jwt.verify(token, key, { algorithms: [algorithm], issuer: cfg.issuer, audience: cfg.audience }) as jwt.JwtPayload;
    } catch {
      throw invalidToken();
    }
  }
}

function invalidToken(): ProblemException {
  return new ProblemException(HttpStatus.UNAUTHORIZED, 'INVALID_OR_EXPIRED_TOKEN', 'Token không hợp lệ hoặc đã hết hạn.');
}
