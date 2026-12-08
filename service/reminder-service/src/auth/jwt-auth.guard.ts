import { CanActivate, ExecutionContext, Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Request } from 'express';
import type { Principal } from './auth.types';

type Claims = { sub?: unknown; grants?: unknown; patientId?: unknown; doctorId?: unknown; exp?: unknown };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private remoteKeys?: ReturnType<typeof createRemoteJWKSet>;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: Principal }>();
    const authorization = request.header('authorization');
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Bearer token required.' });
    const token = authorization.slice(7).trim();
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Bearer token required.' });

    const issuer = this.config.get<string>('REMINDER_JWT_ISSUER');
    const audience = this.config.get<string>('REMINDER_JWT_AUDIENCE');
    const jwksUrl = this.config.get<string>('REMINDER_JWKS_URL');
    const secret = this.config.get<string>('REMINDER_JWT_HS256_SECRET');
    const production = this.config.get<string>('NODE_ENV') === 'production';
    const useHs256 = !jwksUrl && Boolean(secret) && !production;
    let invalidProductionJwks = false;
    if (production && jwksUrl) {
      try { invalidProductionJwks = new URL(jwksUrl).protocol !== 'https:'; } catch { invalidProductionJwks = true; }
    }
    if (!issuer || !audience || (!jwksUrl && !useHs256) || invalidProductionJwks) {
      throw new ServiceUnavailableException({ code: 'AUTH_CONFIGURATION_MISSING', message: 'JWT verification is not configured.' });
    }

    try {
      const hmacKey = useHs256 ? new Uint8Array(Buffer.from(secret!, 'base64url')) : undefined;
      if (hmacKey && hmacKey.length < 32) throw new Error('HS256 key must contain at least 32 bytes');
      const key = hmacKey
        ? hmacKey
        : this.getJwks(jwksUrl!);
      const algorithms = hmacKey ? ['HS256'] : ['RS256'];
      const { payload } = await jwtVerify(token, key, { issuer, audience, algorithms });
      const claims = payload as Claims;
      const userId = typeof claims.sub === 'string' ? claims.sub : '';
      if (!isUuid(userId) || typeof claims.exp !== 'number') throw new Error('sub or exp claim missing or invalid');
      const grants = parseGrants(claims.grants);
      const permissions = [...new Set(grants.map((grant) => grant.permission))];
      const dataScopes = [...new Set(grants.map((grant) => grant.scope))];
      request.user = {
        userId, permissions, dataScopes,
        patientId: optionalUuid(claims.patientId), doctorId: optionalUuid(claims.doctorId),
        branchIds: [...new Set(grants.flatMap((grant) => grant.branchIds ?? []))], grants, expiresAt: claims.exp * 1000,
      };
      return true;
    } catch {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Bearer token is invalid or expired.' });
    }
  }

  private getJwks(url: string): ReturnType<typeof createRemoteJWKSet> {
    if (!this.remoteKeys) this.remoteKeys = createRemoteJWKSet(new URL(url));
    return this.remoteKeys;
  }
}

function parseGrants(value: unknown): NonNullable<Principal['grants']> {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .filter((item) => typeof item.permission === 'string' && ['SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL'].includes(String(item.scope)))
    .map((item) => ({ permission: item.permission as string, scope: item.scope as string,
      branchIds: uuidArray(item.branchIds), doctorIds: uuidArray(item.doctorIds) }));
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function optionalUuid(value: unknown): string | undefined {
  return typeof value === 'string' && isUuid(value) ? value : undefined;
}

function uuidArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && isUuid(entry)) : [];
}
