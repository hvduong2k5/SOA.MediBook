import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { APP_CONFIG, AppConfig } from '../config';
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
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers['authorization'];
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new ProblemException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Thiếu hoặc sai định dạng Bearer token.');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new ProblemException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Bearer token rỗng.');
    }

    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(token, this.config.jwt.signingKey, {
        algorithms: ['HS256'],
        issuer: this.config.jwt.issuer,
        audience: this.config.jwt.audience,
      }) as jwt.JwtPayload;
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
}
