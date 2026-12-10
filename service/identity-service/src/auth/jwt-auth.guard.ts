import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { JwtKeyService } from './jwt-key.service';
import { IDENTITY_DB, type Principal } from './auth.types';
import { isUuid } from '../common/uuid';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly keys: JwtKeyService, @Inject(IDENTITY_DB) private readonly db: Pool) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: Principal }>();
    const token = request.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Bearer token required.' });
    try {
      const claims = await this.keys.verifyAccessToken(token);
      const userId = stringClaim(claims.sub);
      const sessionId = stringClaim(claims.sid);
      const expiresAt = typeof claims.exp === 'number' ? claims.exp * 1000 : 0;
      if (!isUuid(userId) || !isUuid(sessionId) || !expiresAt) throw new Error('Required token claims are missing');
      const isLogout = request.method === 'POST' && request.path === '/api/v1/auth/logout';
      if (!isLogout) {
        const session = await this.db.query(
          `SELECT 1 FROM user_sessions s JOIN users u ON u.user_id=s.user_id
           WHERE s.session_id=$1 AND s.user_id=$2 AND s.status='ACTIVE' AND s.expires_at > now()
             AND u.status='ACTIVE'`, [sessionId, userId],
        );
        if (!session.rowCount) throw new Error('Session is no longer active');
      }
      // A signed, unexpired token may repeat logout; the controller still checks its permission and session ID.
      const grants = parseGrants(claims.grants);
      request.user = {
        userId,
        sessionId,
        roles: stringArray(claims.roles),
        permissions: [...new Set(grants.map((grant) => grant.permission))],
        dataScopes: [...new Set(grants.map((grant) => grant.scope))],
        branchIds: stringArray(claims.branchIds),
        grants,
        expiresAt,
      };
      return true;
    } catch {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Bearer token is invalid or expired.' });
    }
  }
}

function stringClaim(value: unknown): string { return typeof value === 'string' ? value : ''; }
function stringArray(value: unknown): string[] { return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []; }
function parseGrants(value: unknown): Principal['grants'] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .filter((item) => typeof item.permission === 'string' && ['SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL'].includes(String(item.scope)))
    .map((item) => ({ permission: item.permission as string, scope: item.scope as string,
      branchIds: Array.isArray(item.branchIds) ? item.branchIds.filter((id): id is string => typeof id === 'string' && isUuid(id)) : [],
      doctorIds: Array.isArray(item.doctorIds) ? item.doctorIds.filter((id): id is string => typeof id === 'string' && isUuid(id)) : [] }));
}
