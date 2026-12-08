import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { JwtKeyService } from './jwt-key.service';
import { IDENTITY_DB, type Principal } from './auth.types';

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
      const session = await this.db.query(
        `SELECT 1 FROM user_sessions s JOIN users u ON u.user_id=s.user_id
         WHERE s.session_id=$1 AND s.user_id=$2 AND s.status='ACTIVE' AND s.expires_at > now()
           AND u.status='ACTIVE'`, [sessionId, userId],
      );
      if (!session.rowCount) throw new Error('Session is no longer active');
      request.user = {
        userId,
        sessionId,
        roles: stringArray(claims.roles),
        permissions: stringArray(claims.permissions ?? claims.perms),
        dataScopes: stringArray(claims.dataScopes ?? claims.scopes),
        branchIds: stringArray(claims.branchIds),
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
function isUuid(value: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
