import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { decodeProtectedHeader, exportJWK, importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { restrictUnlinkedPatientGrants } from './token-grants';

@Injectable()
export class JwtKeyService {
  private signingKey?: ReturnType<typeof importPKCS8>;

  constructor(private readonly config: ConfigService) {}

  async issueAccessToken(input: {
    userId: string;
    sessionId: string;
    patientId?: string;
    roles: string[];
    permissions: string[];
    dataScopes: string[];
    branchIds: string[];
    grants: Array<{ permission: string; scope: string; branchIds?: string[]; doctorIds?: string[] }>;
  }): Promise<string> {
    const hasPatientSelfGrant = input.roles.includes('PATIENT') && input.grants.some((grant) => grant.scope === 'SELF');
    const effectiveGrants = restrictUnlinkedPatientGrants({
      roles: input.roles,
      permissions: input.permissions,
      dataScopes: input.dataScopes,
      scopedGrants: input.grants,
    }, input.patientId);
    const kid = this.config.get<string>('JWT_KEY_ID');
    const issuer = this.config.get<string>('JWT_ISSUER');
    const audience = this.config.get<string>('JWT_AUDIENCE');
    if (!kid || !issuer || !audience) throw this.configurationError();
    const doctorIds = [...new Set(effectiveGrants.scopedGrants.flatMap((grant) => grant.doctorIds ?? []))];
    const claims = {
      sid: input.sessionId,
      tokenUse: 'access',
      patientId: hasPatientSelfGrant && input.patientId ? input.patientId : undefined,
      doctorIds,
      doctorId: doctorIds.length === 1 ? doctorIds[0] : undefined,
      roles: input.roles,
      perms: [...new Set(effectiveGrants.scopedGrants.map((grant) => grant.permission))],
      permissions: [...new Set(effectiveGrants.scopedGrants.map((grant) => grant.permission))],
      scopes: [...new Set(effectiveGrants.scopedGrants.map((grant) => grant.scope))],
      dataScopes: [...new Set(effectiveGrants.scopedGrants.map((grant) => grant.scope))],
      branchIds: [...new Set(effectiveGrants.scopedGrants.flatMap((grant) => grant.branchIds ?? []))],
      grants: effectiveGrants.scopedGrants,
    };
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(input.userId)
      .setIssuedAt()
      .setExpirationTime(this.config.get<string>('JWT_ACCESS_TOKEN_TTL') ?? '15m')
      .setJti(randomUUID())
      .sign(await this.getSigningKey());
  }

  async verifyAccessToken(token: string): Promise<Record<string, unknown>> {
    const issuer = this.config.get<string>('JWT_ISSUER');
    const audience = this.config.get<string>('JWT_AUDIENCE');
    if (!issuer || !audience) throw this.configurationError();
    const header = decodeProtectedHeader(token);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Invalid bearer token header');
    const entry = this.getPublicKeyEntries().find((candidate) => candidate.kid === header.kid);
    if (!entry) throw new Error('Unknown bearer token key');
    const key = await importSPKI(entry.publicKey, 'RS256');
    const { payload } = await jwtVerify(token, key, { issuer, audience, algorithms: ['RS256'] });
    return payload as Record<string, unknown>;
  }

  async jwks(): Promise<{ keys: Record<string, unknown>[] }> {
    try {
      const keys = await Promise.all(this.getPublicKeyEntries().map(async ({ kid, publicKey }) => ({
        ...await exportJWK(await importSPKI(publicKey, 'RS256')),
        kid,
        use: 'sig',
        alg: 'RS256',
      })));
      return { keys };
    } catch {
      throw this.configurationError();
    }
  }

  private getPublicKeyEntries(): Array<{ kid: string; publicKey: string }> {
    const activeKid = this.config.get<string>('JWT_KEY_ID');
    const activePublicKey = this.pem(this.config.get<string>('JWT_SIGNING_PUBLIC_KEY'));
    const previous = this.config.get<string>('JWT_PREVIOUS_PUBLIC_KEYS_JSON');
    if (!activeKid || !activePublicKey) throw this.configurationError();
    let older: Array<{ kid: string; publicKey: string }> = [];
    try {
      older = previous ? JSON.parse(previous) as Array<{ kid: string; publicKey: string }> : [];
      if (!Array.isArray(older) || older.some((entry) => !entry.kid || !entry.publicKey)) throw new Error('Invalid rotation keys');
    } catch {
      throw this.configurationError();
    }
    return [{ kid: activeKid, publicKey: activePublicKey }, ...older.map((entry) => ({ ...entry, publicKey: this.pem(entry.publicKey) }))];
  }

  private getSigningKey(): ReturnType<typeof importPKCS8> {
    if (!this.signingKey) {
      const privateKey = this.pem(this.config.get<string>('JWT_SIGNING_PRIVATE_KEY'));
      if (!privateKey) throw this.configurationError();
      this.signingKey = importPKCS8(privateKey, 'RS256');
    }
    return this.signingKey;
  }

  private pem(value?: string): string {
    return value?.replace(/\\n/g, '\n').trim() ?? '';
  }

  private configurationError(): ServiceUnavailableException {
    return new ServiceUnavailableException({ code: 'AUTH_CONFIGURATION_MISSING', message: 'JWT signing keys are not configured.' });
  }
}
