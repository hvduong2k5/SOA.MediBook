import { ConflictException, HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { IDENTITY_DB, type Principal, type TokenPair, type UserRecord } from './auth.types';
import type { ChangePasswordRequest, LoginRequest, RegisterRequest } from './auth.dto';
import { JwtKeyService } from './jwt-key.service';

interface RequestContext {
  ipAddress?: string;
  userAgent?: string;
  correlationId: string;
}

interface Grants {
  roles: string[];
  permissions: string[];
  dataScopes: string[];
  branchIds: string[];
  scopedGrants: Array<{ permission: string; scope: string; branchIds?: string[]; doctorIds?: string[] }>;
}

interface SessionRecord {
  session_id: string;
  user_id: string;
  refresh_token_hash: string;
  consumed_refresh_token_hashes: string[];
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  expires_at: Date;
  revoked_at: Date | null;
}

@Injectable()
export class AuthService {
  private dummyPasswordHash?: Promise<string>;
  private consumerFailures = 0;
  private consumerCircuitOpenUntil = 0;

  constructor(
    @Inject(IDENTITY_DB) private readonly db: Pool,
    private readonly config: ConfigService,
    private readonly jwt: JwtKeyService,
  ) {}

  async registerPatient(body: RegisterRequest, idempotencyKey: string | undefined, context: RequestContext) {
    if (!body.email?.trim() && !body.phone?.trim()) {
      throw this.http(422, 'CONTACT_REQUIRED', 'Provide an email address or phone number.');
    }
    if (!idempotencyKey || idempotencyKey.length > 120) {
      throw this.http(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required.');
    }
    const encryption = this.idempotencyKey();
    const requestHash = this.requestHash(body);
    const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 });
    const reservation = await this.transaction(async (client) => {
      await client.query(
        `DELETE FROM idempotency_records
         WHERE principal_key = 'public:register' AND operation_scope = 'registerPatient'
           AND idempotency_key = $1 AND expires_at <= now()`, [idempotencyKey],
      );
      await client.query(
        `INSERT INTO idempotency_records(principal_key, operation_scope, idempotency_key, request_hash)
         VALUES ('public:register', 'registerPatient', $1, $2)
         ON CONFLICT (principal_key, operation_scope, idempotency_key) DO NOTHING`,
        [idempotencyKey, requestHash],
      );
      const result = await client.query<IdempotencyRecord>(
        `SELECT * FROM idempotency_records
         WHERE principal_key = 'public:register' AND operation_scope = 'registerPatient' AND idempotency_key = $1
         FOR UPDATE`, [idempotencyKey],
      );
      const record = result.rows[0];
      if (!record) throw this.http(503, 'IDEMPOTENCY_UNAVAILABLE', 'Registration could not be reserved.');
      if (record.request_hash.trim() !== requestHash) {
        throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'Idempotency-Key was already used with a different request.' });
      }
      if (record.state === 'COMPLETED' && record.response_body_encrypted) {
        return { userId: record.resource_id ?? '', replay: this.decryptResponse(record, encryption) as TokenPair };
      }

      let userId = record.resource_id ?? undefined;
      if (!userId) {
        const user = await client.query<{ user_id: string }>(
          `INSERT INTO users(username, email, phone, password_hash, status)
           VALUES ($1, $2, $3, $4, 'PENDING') RETURNING user_id`,
          [body.username.trim().toLowerCase(), body.email?.trim().toLowerCase() ?? null, body.phone?.trim() ?? null, passwordHash],
        );
        userId = user.rows[0].user_id;
        const role = await client.query<{ role_id: string }>(`SELECT role_id FROM roles WHERE role_code = 'PATIENT'`);
        if (!role.rows[0]) throw this.http(503, 'IDENTITY_SEED_MISSING', 'The PATIENT role has not been seeded.');
        await client.query(`INSERT INTO user_roles(user_id, role_id) VALUES ($1, $2)`, [userId, role.rows[0].role_id]);
        await client.query(
          `INSERT INTO user_role_scopes(user_id, role_id, scope_type) VALUES ($1, $2, 'SELF') ON CONFLICT DO NOTHING`,
          [userId, role.rows[0].role_id],
        );
        await client.query(
          `UPDATE idempotency_records SET resource_type='USER', resource_id=$2, updated_at=now()
           WHERE principal_key='public:register' AND operation_scope='registerPatient' AND idempotency_key=$1`,
          [idempotencyKey, userId],
        );
      }
      return { userId, replay: undefined };
    });

    if (reservation.replay) return this.envelope(reservation.replay, context);
    const patientId = await this.createPatientProfile(reservation.userId, body, idempotencyKey, context);

    const tokenPair = await this.transaction(async (client) => {
      const account = await this.findUserById(client, reservation.userId, true);
      if (!account) throw this.http(503, 'REGISTRATION_STATE_MISSING', 'Registration is waiting for recovery.');
      await this.storePatientId(client, account.user_id, patientId);
      await client.query(`UPDATE users SET status='ACTIVE', last_login_at=now(), updated_at=now() WHERE user_id=$1`, [account.user_id]);
      account.status = 'ACTIVE';
      const pair = await this.createSessionAndTokens(client, account, context);
      await this.audit(client, account.user_id, account.user_id, 'REGISTER_SUCCESS', 'SUCCESS', context, { role: 'PATIENT' });
      const encrypted = this.encryptResponse(pair, encryption);
      await client.query(
        `UPDATE idempotency_records
         SET state='COMPLETED', response_status=201, response_body_encrypted=$2, response_key_version=$3,
             updated_at=now(), completed_at=now()
         WHERE principal_key='public:register' AND operation_scope='registerPatient' AND idempotency_key=$1`,
        [idempotencyKey, encrypted, encryption.version],
      );
      return pair;
    });
    return this.envelope(tokenPair, context);
  }

  async login(body: LoginRequest, context: RequestContext) {
    const ip = context.ipAddress ?? '0.0.0.0';
    const attempts = await this.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM identity_audit_logs
       WHERE action_code='LOGIN_FAILURE' AND ip_address=$1::inet AND occurred_at >= now() - INTERVAL '1 minute'`, [ip],
    );
    if (Number(attempts.rows[0]?.count ?? 0) >= 5) {
      throw this.http(429, 'RATE_LIMITED', 'Too many login attempts.');
    }
    const identifier = body.usernameOrContact.trim();
    const result = await this.db.query<UserRecord>(
      `SELECT * FROM users
       WHERE lower(username)=lower($1) OR lower(email)=lower($1) OR phone=$1
       LIMIT 1`, [identifier],
    );
    const account = result.rows[0];
    const validPassword = account
      ? await this.verifyPassword(account.password_hash, body.password)
      : await this.verifyDummyPassword(body.password);
    if (!account || !validPassword || account.status !== 'ACTIVE') {
      await this.audit(this.db, null, account?.user_id ?? null, 'LOGIN_FAILURE', 'FAILURE', context, {});
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Username or password is incorrect.' });
    }
    const pair = await this.transaction(async (client) => {
      const current = await this.findUserById(client, account.user_id, true);
      if (!current || current.status !== 'ACTIVE') throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Username or password is incorrect.' });
      const issued = await this.createSessionAndTokens(client, current, context);
      await client.query(`UPDATE users SET last_login_at=now(), updated_at=now() WHERE user_id=$1`, [current.user_id]);
      await this.audit(client, current.user_id, current.user_id, 'LOGIN_SUCCESS', 'SUCCESS', context, {});
      return issued;
    });
    return this.envelope(pair, context);
  }

  async refresh(refreshToken: string, context: RequestContext) {
    const tokenHash = this.hashToken(refreshToken);
    const outcome = await this.transaction(async (client) => {
      const found = await client.query<SessionRecord>(
        `SELECT * FROM user_sessions
         WHERE refresh_token_hash=$1 OR $1=ANY(consumed_refresh_token_hashes)
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [tokenHash],
      );
      const session = found.rows[0];
      if (!session) return { invalid: true as const };
      const reused = session.consumed_refresh_token_hashes?.includes(tokenHash) ?? false;
      if (reused) {
        if (session.status === 'ACTIVE') {
          await client.query(`UPDATE user_sessions SET status='REVOKED', revoked_at=now() WHERE session_id=$1`, [session.session_id]);
          await this.audit(client, session.user_id, session.user_id, 'REFRESH_REUSE_DETECTED', 'FAILURE', context, { sessionId: session.session_id });
        }
        return { invalid: true as const };
      }
      if (session.status !== 'ACTIVE' || session.expires_at.getTime() <= Date.now()) {
        if (session.status === 'ACTIVE') await client.query(`UPDATE user_sessions SET status='EXPIRED' WHERE session_id=$1`, [session.session_id]);
        return { invalid: true as const };
      }
      const account = await this.findUserById(client, session.user_id, true);
      if (!account || account.status !== 'ACTIVE') {
        await client.query(`UPDATE user_sessions SET status='REVOKED', revoked_at=now() WHERE session_id=$1`, [session.session_id]);
        return { invalid: true as const };
      }
      const nextRefreshToken = randomBytes(32).toString('base64url');
      const nextHash = this.hashToken(nextRefreshToken);
      const grants = await this.loadGrants(client, account.user_id);
      const patientId = await this.resolvePatientId(client, account.user_id, grants);
      const accessToken = await this.jwt.issueAccessToken({
        userId: account.user_id, sessionId: session.session_id, roles: grants.roles,
        permissions: grants.permissions, dataScopes: grants.dataScopes, branchIds: grants.branchIds, grants: grants.scopedGrants,
        patientId,
      });
      await client.query(
        `UPDATE user_sessions
         SET consumed_refresh_token_hashes=array_append(consumed_refresh_token_hashes, refresh_token_hash),
             refresh_token_hash=$2, expires_at=$3
         WHERE session_id=$1`, [session.session_id, nextHash, this.refreshExpiry()],
      );
      await this.audit(client, account.user_id, account.user_id, 'REFRESH_SUCCESS', 'SUCCESS', context, { sessionId: session.session_id });
      return { pair: this.tokenPair(accessToken, nextRefreshToken, account, grants) };
    });
    if ('invalid' in outcome) {
      throw new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', message: 'Refresh token is invalid or expired.' });
    }
    return this.envelope(outcome.pair, context);
  }

  async logout(principal: Principal, refreshToken: string | undefined, context: RequestContext) {
    await this.transaction(async (client) => {
      const tokenHash = refreshToken ? this.hashToken(refreshToken) : null;
      const result = await client.query<{ session_id: string }>(
        `UPDATE user_sessions SET status='REVOKED', revoked_at=COALESCE(revoked_at, now())
         WHERE user_id=$1 AND session_id=$2 AND status='ACTIVE'
           AND ($3::text IS NULL OR refresh_token_hash=$3 OR $3=ANY(consumed_refresh_token_hashes))
         RETURNING session_id`, [principal.userId, principal.sessionId, tokenHash],
      );
      if (result.rowCount) await this.audit(client, principal.userId, principal.userId, 'LOGOUT_SUCCESS', 'SUCCESS', context, { sessionId: principal.sessionId });
    });
    return { data: {}, message: 'Signed out.', requestId: context.correlationId };
  }

  async currentAccount(principal: Principal, context: RequestContext) {
    const result = await this.db.query<UserRecord & { email_verified_at: Date | null; phone_verified_at: Date | null; password_changed_at: Date }>(
      `SELECT user_id, username, email, phone, status, email_verified_at, phone_verified_at,
              last_login_at, password_changed_at, created_at, updated_at
       FROM users WHERE user_id=$1`, [principal.userId],
    );
    const account = result.rows[0];
    if (!account) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Account is not available.' });
    const grants = await this.db.connect();
    let currentGrants: Grants;
    let patientId: string | undefined;
    try {
      currentGrants = await this.loadGrants(grants, principal.userId);
      patientId = await this.resolvePatientId(grants, principal.userId, currentGrants);
    } finally { grants.release(); }
    return { data: { ...this.safeUser(account), patientId: patientId ?? null, currentSessionId: principal.sessionId, roles: currentGrants.roles, grants: currentGrants.scopedGrants }, requestId: context.correlationId };
  }

  async changePassword(principal: Principal, body: ChangePasswordRequest, context: RequestContext) {
    if (body.currentPassword === body.newPassword) {
      throw this.http(422, 'PASSWORD_UNCHANGED', 'New password must differ from the current password.');
    }
    const result = await this.db.query<UserRecord>(`SELECT * FROM users WHERE user_id=$1`, [principal.userId]);
    const account = result.rows[0];
    if (!account || !(await this.verifyPassword(account.password_hash, body.currentPassword))) {
      await this.audit(this.db, principal.userId, principal.userId, 'PASSWORD_CHANGE_FAILURE', 'FAILURE', context, {});
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Current password is incorrect.' });
    }
    const newHash = await argon2.hash(body.newPassword, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 });
    await this.transaction(async (client) => {
      await client.query(`UPDATE users SET password_hash=$2, password_changed_at=now(), updated_at=now() WHERE user_id=$1`, [principal.userId, newHash]);
      await client.query(
        `UPDATE user_sessions SET status='REVOKED', revoked_at=now()
         WHERE user_id=$1 AND session_id<>$2 AND status='ACTIVE'`, [principal.userId, principal.sessionId],
      );
      await this.audit(client, principal.userId, principal.userId, 'PASSWORD_CHANGE_SUCCESS', 'SUCCESS', context, {});
    });
    return { data: {}, message: 'Password changed.', requestId: context.correlationId };
  }

  private async createSessionAndTokens(client: PoolClient, account: UserRecord, context: RequestContext): Promise<TokenPair> {
    const grants = await this.loadGrants(client, account.user_id);
    const patientId = await this.resolvePatientId(client, account.user_id, grants);
    const sessionId = randomUUID();
    const refreshToken = randomBytes(32).toString('base64url');
    const accessToken = await this.jwt.issueAccessToken({
      userId: account.user_id, sessionId, roles: grants.roles,
      permissions: grants.permissions, dataScopes: grants.dataScopes, branchIds: grants.branchIds, grants: grants.scopedGrants,
      patientId,
    });
    await client.query(
      `INSERT INTO user_sessions(session_id,user_id,refresh_token_hash,status,ip_address,user_agent,expires_at)
       VALUES($1,$2,$3,'ACTIVE',$4::inet,$5,$6)`,
      [sessionId, account.user_id, this.hashToken(refreshToken), context.ipAddress ?? null, context.userAgent ?? null, this.refreshExpiry()],
    );
    return this.tokenPair(accessToken, refreshToken, account, grants);
  }

  private tokenPair(accessToken: string, refreshToken: string, account: UserRecord, grants: Grants): TokenPair {
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: Math.floor(durationMs(this.config.get<string>('JWT_ACCESS_TOKEN_TTL') ?? '15m') / 1_000),
      user: {
        userId: account.user_id,
        username: account.username,
        status: account.status,
        roles: grants.roles,
        permissions: grants.permissions,
      },
    };
  }

  private async loadGrants(client: PoolClient, userId: string): Promise<Grants> {
    const result = await client.query<{ role_code: string; permission_code: string | null; scope_type: string | null; scope_id: string | null }>(
      `SELECT r.role_code, p.permission_code, s.scope_type, s.scope_id
       FROM user_roles ur
       JOIN roles r ON r.role_id=ur.role_id
       LEFT JOIN role_permissions rp ON rp.role_id=r.role_id
       LEFT JOIN permissions p ON p.permission_id=rp.permission_id
       LEFT JOIN user_role_scopes s ON s.user_id=ur.user_id AND s.role_id=ur.role_id
         AND (s.expires_at IS NULL OR s.expires_at > now())
       WHERE ur.user_id=$1`, [userId],
    );
    const roles = new Set<string>();
    const permissions = new Set<string>();
    const dataScopes = new Set<string>();
    const branchIds = new Set<string>();
    const scopedGrants = new Map<string, { permission: string; scope: string; branchIds?: string[]; doctorIds?: string[] }>();
    for (const row of result.rows) {
      roles.add(row.role_code);
      if (row.permission_code) permissions.add(row.permission_code);
      if (row.scope_type) dataScopes.add(row.scope_type);
      if (row.scope_type === 'BRANCH' && row.scope_id) branchIds.add(row.scope_id);
      if (row.permission_code && row.scope_type) {
        const key = `${row.permission_code}:${row.scope_type}`;
        const grant = scopedGrants.get(key) ?? {
          permission: row.permission_code,
          scope: row.scope_type,
          ...(row.scope_type === 'BRANCH' ? { branchIds: [] as string[] } : {}),
          ...(row.scope_type === 'ASSIGNED' ? { doctorIds: [] as string[] } : {}),
        };
        if (row.scope_type === 'BRANCH' && row.scope_id) grant.branchIds?.push(row.scope_id);
        if (row.scope_type === 'ASSIGNED' && row.scope_id) grant.doctorIds?.push(row.scope_id);
        scopedGrants.set(key, grant);
      }
    }
    return { roles: [...roles], permissions: [...permissions], dataScopes: [...dataScopes], branchIds: [...branchIds], scopedGrants: [...scopedGrants.values()] };
  }

  private async createPatientProfile(userId: string, body: RegisterRequest, key: string, context: RequestContext): Promise<string> {
    const baseUrl = this.config.get<string>('CONSUMER_SERVICE_URL');
    const serviceToken = this.config.get<string>('IDENTITY_CONSUMER_SERVICE_TOKEN');
    if (!baseUrl || !serviceToken) throw this.http(503, 'CONSUMER_UNAVAILABLE', 'Patient profile service is not configured.');
    if (Date.now() < this.consumerCircuitOpenUntil) {
      throw new HttpException({ code: 'CONSUMER_CIRCUIT_OPEN', message: 'Patient profile service is temporarily unavailable.' }, 503);
    }
    const url = new URL('/api/v1/patients', baseUrl);
    const payload = {
      userId,
      patientCode: `PAT-${userId}`,
      firstName: body.firstName,
      middleName: body.middleName,
      lastName: body.lastName,
      dateOfBirth: body.dateOfBirth,
      gender: body.gender,
    };
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${serviceToken}`,
            'content-type': 'application/json',
            'idempotency-key': key,
            'x-correlation-id': context.correlationId,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(2_000),
        });
        if (response.ok) {
          const result = await response.json() as { data?: { patientId?: unknown } };
          if (typeof result.data?.patientId !== 'string' || !isUuid(result.data.patientId)) {
            throw this.http(503, 'PATIENT_PROFILE_RESPONSE_INVALID', 'Patient profile service returned an invalid profile ID.');
          }
          this.consumerFailures = 0;
          this.consumerCircuitOpenUntil = 0;
          return result.data.patientId;
        }
        if (response.status < 500) throw this.http(503, 'PATIENT_PROFILE_REJECTED', 'Patient profile could not be created.');
        lastError = new Error(`Consumer returned ${response.status}`);
      } catch (error) {
        lastError = error;
        if (error instanceof HttpException) break;
      }
    }
    this.consumerFailures += 1;
    if (this.consumerFailures >= 3) this.consumerCircuitOpenUntil = Date.now() + 15_000;
    await this.audit(this.db, null, userId, 'REGISTER_PROFILE_FAILURE', 'FAILURE', context, { dependency: 'consumer-service' });
    throw this.http(503, 'CONSUMER_UNAVAILABLE', 'Patient profile service is temporarily unavailable.');
  }

  private async resolvePatientId(client: PoolClient, userId: string, grants: Grants): Promise<string | undefined> {
    if (!grants.roles.includes('PATIENT') || !grants.dataScopes.includes('SELF')) return undefined;

    const linked = await client.query<{ patient_id: string }>(
      'SELECT patient_id FROM user_patient_profiles WHERE user_id=$1', [userId],
    );
    if (linked.rows[0]) return linked.rows[0].patient_id;

    const baseUrl = this.config.get<string>('CONSUMER_SERVICE_URL');
    const serviceToken = this.config.get<string>('IDENTITY_CONSUMER_SERVICE_TOKEN');
    if (!baseUrl || !serviceToken) throw this.http(503, 'PATIENT_IDENTITY_UNAVAILABLE', 'Patient profile mapping is not configured.');
    try {
      const url = new URL(`/api/v1/internal/patients/by-user/${encodeURIComponent(userId)}/account`, baseUrl);
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${serviceToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) throw new Error(`Consumer returned ${response.status}`);
      const result = await response.json() as { data?: { patientId?: unknown } };
      if (typeof result.data?.patientId !== 'string' || !isUuid(result.data.patientId)) throw new Error('Consumer returned an invalid patient ID');
      await this.storePatientId(client, userId, result.data.patientId);
      return result.data.patientId;
    } catch {
      throw this.http(503, 'PATIENT_IDENTITY_UNAVAILABLE', 'Patient profile mapping is temporarily unavailable.');
    }
  }

  private async storePatientId(client: PoolClient, userId: string, patientId: string): Promise<void> {
    const stored = await client.query<{ patient_id: string }>(
      `INSERT INTO user_patient_profiles(user_id, patient_id) VALUES($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET patient_id=EXCLUDED.patient_id
       WHERE user_patient_profiles.patient_id=EXCLUDED.patient_id
       RETURNING patient_id`, [userId, patientId],
    );
    if (!stored.rows[0]) throw this.http(503, 'PATIENT_IDENTITY_CONFLICT', 'Patient profile mapping conflicts with the existing account link.');
  }

  private async findUserById(client: PoolClient, userId: string, lock: boolean): Promise<UserRecord | undefined> {
    const result = await client.query<UserRecord>(`SELECT * FROM users WHERE user_id=$1${lock ? ' FOR UPDATE' : ''}`, [userId]);
    return result.rows[0];
  }

  private async verifyPassword(hash: string, password: string): Promise<boolean> {
    try { return await argon2.verify(hash, password); } catch { return false; }
  }

  private async verifyDummyPassword(password: string): Promise<boolean> {
    this.dummyPasswordHash ??= argon2.hash(randomBytes(24).toString('hex'), { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 });
    return argon2.verify(await this.dummyPasswordHash, password).catch(() => false);
  }

  private safeUser(account: UserRecord & { email_verified_at: Date | null; phone_verified_at: Date | null; password_changed_at: Date }) {
    return {
      userId: account.user_id, username: account.username, email: account.email, phone: account.phone,
      status: account.status, emailVerifiedAt: account.email_verified_at?.toISOString() ?? null,
      phoneVerifiedAt: account.phone_verified_at?.toISOString() ?? null,
      lastLoginAt: account.last_login_at?.toISOString() ?? null,
      passwordChangedAt: account.password_changed_at.toISOString(),
      createdAt: account.created_at.toISOString(), updatedAt: account.updated_at.toISOString(),
    };
  }

  private envelope(pair: TokenPair, context: RequestContext) { return { data: pair, requestId: context.correlationId }; }
  private hashToken(token: string): string { return createHash('sha256').update(token).digest('hex'); }
  private requestHash(body: RegisterRequest): string {
    const canonical = Object.fromEntries(Object.entries(body).sort(([a], [b]) => a.localeCompare(b)));
    return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  }
  private refreshExpiry(): Date { return new Date(Date.now() + durationMs(this.config.get<string>('JWT_REFRESH_TOKEN_TTL') ?? '30d')); }

  private async audit(
    queryable: Pool | PoolClient,
    actorUserId: string | null,
    targetUserId: string | null,
    action: string,
    outcome: 'SUCCESS' | 'FAILURE',
    context: RequestContext,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await queryable.query(
      `INSERT INTO identity_audit_logs(actor_user_id,target_user_id,action_code,outcome,ip_address,metadata)
       VALUES($1,$2,$3,$4,$5::inet,$6::jsonb)`,
      [actorUserId, targetUserId, action, outcome, context.ipAddress ?? null, JSON.stringify(metadata)],
    );
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'IDENTITY_ALREADY_EXISTS', message: 'An account with these details already exists.' });
      throw error;
    } finally {
      client.release();
    }
  }

  private idempotencyKey(): { key: Buffer; version: string } {
    const encoded = this.config.get<string>('IDEMPOTENCY_ENCRYPTION_KEY');
    const version = this.config.get<string>('IDEMPOTENCY_ENCRYPTION_KEY_VERSION') ?? 'v1';
    const key = encoded ? Buffer.from(encoded, 'base64') : Buffer.alloc(0);
    if (key.length !== 32) throw this.http(503, 'IDEMPOTENCY_ENCRYPTION_NOT_CONFIGURED', 'Registration replay encryption is not configured.');
    return { key, version };
  }

  private encryptResponse(value: TokenPair, encryption: { key: Buffer; version: string }): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryption.key, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  }

  private decryptResponse(record: IdempotencyRecord, encryption: { key: Buffer; version: string }): TokenPair {
    if (record.response_key_version !== encryption.version || !record.response_body_encrypted) {
      throw this.http(503, 'IDEMPOTENCY_KEY_VERSION_UNAVAILABLE', 'The registration replay key is unavailable.');
    }
    try {
      const stored = record.response_body_encrypted;
      const decipher = createDecipheriv('aes-256-gcm', encryption.key, stored.subarray(0, 12));
      decipher.setAuthTag(stored.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()]).toString('utf8')) as TokenPair;
    } catch {
      throw this.http(503, 'IDEMPOTENCY_RESPONSE_UNAVAILABLE', 'The registration response could not be recovered.');
    }
  }

  private http(status: number, code: string, message: string): HttpException {
    return new HttpException({ code, message }, status);
  }
}

interface IdempotencyRecord {
  state: 'IN_PROGRESS' | 'COMPLETED';
  request_hash: string;
  resource_id: string | null;
  response_body_encrypted: Buffer | null;
  response_key_version: string | null;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === '23505';
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function durationMs(value: string): number {
  const match = value.trim().match(/^(\d+)(s|m|h|d)$/i);
  if (!match) return 30 * 24 * 60 * 60 * 1000;
  const amount = Number(match[1]);
  return amount * ({ s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as Record<string, number>)[match[2].toLowerCase()];
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
