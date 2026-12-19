import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { verifyTokenWithJwks } from './jwks-verifier';
import { ProblemException } from './problem-details';

export interface Principal {
  userId: string;
  principalKey: string;
  isService: boolean;
  roles: string[];
  permissions: string[];
  doctorId?: string;
  assignedPatientIds?: string[];
  branchPatientIds?: string[];
  branchIds?: string[];
}

export interface AuthenticatedRequest {
  principal?: Principal;
  traceId?: string;
  correlationId?: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Verifies Bearer JWT (User or Service-to-Service token) issued by Identity & Access Service.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers['authorization'];
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new ProblemException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Thiếu hoặc sai định dạng Bearer token.',
      );
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new ProblemException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Bearer token rỗng.',
      );
    }

    try {
      const payload = await this.verify(token);

      const isService =
        payload.tokenType === 'SERVICE' ||
        typeof payload.clientId === 'string' ||
        (typeof payload.sub === 'string' && payload.sub.startsWith('service:'));

      const subject = typeof payload.sub === 'string'
        ? payload.sub
        : typeof payload.userId === 'string'
          ? payload.userId
          : typeof payload.clientId === 'string'
            ? payload.clientId
            : '';

      if (!subject) {
        throw new ProblemException(
          HttpStatus.UNAUTHORIZED,
          'INVALID_TOKEN_SUBJECT',
          'Token thiếu định danh principal.',
        );
      }

      const principalKey = isService
        ? subject.startsWith('service:')
          ? subject
          : `service:${subject}`
        : `user:${subject}`;

      const branchIds = Array.isArray(payload.branchIds)
        ? payload.branchIds.map(String)
        : typeof payload.branchId === 'string'
          ? [payload.branchId]
          : undefined;

      req.principal = {
        userId: subject,
        principalKey,
        isService,
        roles: Array.isArray(payload.roles) ? payload.roles.map(String) : [],
        permissions: Array.isArray(payload.permissions) ? payload.permissions.map(String) : [],
        doctorId: typeof payload.doctorId === 'string' ? payload.doctorId : undefined,
        assignedPatientIds: Array.isArray(payload.assignedPatientIds)
          ? payload.assignedPatientIds.map(String)
          : undefined,
        branchPatientIds: Array.isArray(payload.branchPatientIds)
          ? payload.branchPatientIds.map(String)
          : undefined,
        branchIds,
      };
      return true;
    } catch (err) {
      if (err instanceof ProblemException) throw err;
      throw new ProblemException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_OR_EXPIRED_TOKEN',
        'Token không hợp lệ hoặc đã hết hạn.',
      );
    }
  }

  /** JWT_VERIFICATION=jwks: RS256 qua JWKS của Identity (token qua Gateway); mặc định hs256 cho test/dev cô lập. */
  private async verify(token: string): Promise<jwt.JwtPayload> {
    const issuer = process.env.JWT_ISSUER || 'https://identity.medibook.local';
    const audience = process.env.JWT_AUDIENCE || 'medibook-api';
    if (process.env.JWT_VERIFICATION === 'jwks') {
      return verifyTokenWithJwks(token, issuer, audience);
    }
    const secret = process.env.JWT_SIGNING_KEY || 'change-me-in-local-only';
    return jwt.verify(token, secret, { issuer, audience }) as jwt.JwtPayload;
  }
}
