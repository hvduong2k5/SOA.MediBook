import { ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { IDENTITY_DB, type Principal } from './auth.types';
import { Inject } from '@nestjs/common';
import type {
  AdminCreateRoleDto, AdminCreateUserDto, AdminListQueryDto, AdminSetUserStatusDto, AdminUpdateRoleDto, AdminUpdateUserDto,
  IdentityAuditQueryDto, ReplaceRolePermissionsDto, ReplaceUserRolesDto, ReplaceUserScopesDto,
} from './admin.dto';

type DbRow = Record<string, any>;
type Context = { correlationId: string; ipAddress?: string };
type Page<T> = { data: T[]; meta: { page: number; size: number; totalElements: number; totalPages: number }; requestId: string };
type Envelope<T> = { data: T; requestId: string };

@Injectable()
export class AdminService {
  constructor(@Inject(IDENTITY_DB) private readonly db: Pool, private readonly config: ConfigService) {}

  async listUsers(query: AdminListQueryDto & { keyword?: string; roleCode?: string }, context: Context): Promise<Page<unknown>> {
    const filters: string[] = [];
    const values: unknown[] = [];
    addFilter(filters, values, 'u.status = ?', query.status);
    addFilter(filters, values, 'r.role_code = ?', query.roleCode);
    if (query.keyword) {
      values.push(`%${query.keyword.trim()}%`);
      filters.push(`(u.username ILIKE $${values.length} OR COALESCE(u.email, '') ILIKE $${values.length}
        OR COALESCE(u.phone, '') ILIKE $${values.length} OR u.user_id::text ILIKE $${values.length})`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const count = await this.db.query(`SELECT COUNT(DISTINCT u.user_id)::int AS total FROM users u
      LEFT JOIN user_roles ur ON ur.user_id=u.user_id LEFT JOIN roles r ON r.role_id=ur.role_id ${where}`, values);
    const order = userSort(query.sort);
    const rows = await this.db.query(`SELECT u.user_id,u.username,u.email,u.phone,u.status,u.email_verified_at,u.phone_verified_at,
        u.last_login_at,u.password_changed_at,u.created_at,u.updated_at,
        COALESCE(array_agg(DISTINCT r.role_code) FILTER (WHERE r.role_code IS NOT NULL), ARRAY[]::text[]) AS roles,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('roleCode', rs.role_code, 'scopeType', urs.scope_type, 'scopeId', urs.scope_id))
          FROM user_role_scopes urs LEFT JOIN roles rs ON rs.role_id = urs.role_id WHERE urs.user_id = u.user_id), '[]'::jsonb) AS data_scopes
      FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.user_id LEFT JOIN roles r ON r.role_id=ur.role_id ${where}
      GROUP BY u.user_id ORDER BY ${order} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, query.size ?? 20, (query.page ?? 0) * (query.size ?? 20)]);
    return page(rows.rows.map(mapUser), query.page ?? 0, query.size ?? 20, Number(count.rows[0]?.total ?? 0), context.correlationId);
  }

  async createUser(principal: Principal, body: AdminCreateUserDto, key: string | undefined, context: Context): Promise<Envelope<unknown>> {
    this.requireGlobal(principal, 'role.manage', body.roleIds?.length);
    if (!body.email?.trim() && !body.phone?.trim()) throw new UnprocessableEntityException({ code: 'CONTACT_REQUIRED', message: 'Provide an email address or phone number.' });
    if (body.status === 'ACTIVE' && !body.password) throw new UnprocessableEntityException({ code: 'PASSWORD_REQUIRED', message: 'An active account must have an initial password.' });
    const initialPassword = body.password ?? randomBytes(36).toString('base64url');
    const passwordHash = await argon2.hash(initialPassword, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 });
    const data = await this.idempotent(principal, 'createUser', key, body, async (client) => {
      const rows = await client.query(`INSERT INTO users(username,email,phone,password_hash,status)
        VALUES($1,$2,$3,$4,$5) RETURNING user_id,username,email,phone,status,email_verified_at,phone_verified_at,
          last_login_at,password_changed_at,created_at,updated_at`, [body.username.trim().toLowerCase(), body.email?.trim().toLowerCase() ?? null,
        body.phone?.trim() ?? null, passwordHash, body.status ?? 'PENDING']);
      const user = rows.rows[0];
      if (body.roleIds?.length) await this.replaceRoles(client, principal.userId, user.user_id, body.roleIds);
      await this.audit(client, principal.userId, user.user_id, 'ADMIN_USER_CREATED', context, { status: user.status, roleCount: body.roleIds?.length ?? 0 });
      return { ...mapUser(user), roles: [] };
    });
    return { data, requestId: context.correlationId };
  }

  async getUser(userId: string, context: Context): Promise<Envelope<unknown>> {
    const rows = await this.db.query(`SELECT u.user_id,u.username,u.email,u.phone,u.status,u.email_verified_at,u.phone_verified_at,
        u.last_login_at,u.password_changed_at,u.created_at,u.updated_at,
        COALESCE(array_agg(DISTINCT r.role_code) FILTER (WHERE r.role_code IS NOT NULL), ARRAY[]::text[]) AS roles,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('roleCode', rs.role_code, 'scopeType', urs.scope_type, 'scopeId', urs.scope_id))
          FROM user_role_scopes urs LEFT JOIN roles rs ON rs.role_id = urs.role_id WHERE urs.user_id = u.user_id), '[]'::jsonb) AS data_scopes
      FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.user_id LEFT JOIN roles r ON r.role_id=ur.role_id
      WHERE u.user_id=$1 GROUP BY u.user_id`, [userId]);
    if (!rows.rows[0]) throw this.userNotFound();
    return { data: mapUser(rows.rows[0]), requestId: context.correlationId };
  }

  async updateUser(principal: Principal, userId: string, body: AdminUpdateUserDto, context: Context): Promise<Envelope<unknown>> {
    if (!Object.keys(body).length) throw new UnprocessableEntityException({ code: 'EMPTY_UPDATE', message: 'At least one field is required.' });
    this.requireGlobal(principal, 'role.manage', body.roleIds?.length);
    if (body.status && ['LOCKED', 'DISABLED'].includes(body.status)) {
      // Status changes belong to the dedicated route, which requires a reason.
      throw new UnprocessableEntityException({ code: 'STATUS_REASON_REQUIRED', message: 'Use the status endpoint and provide a reason.' });
    }
    const passwordHash = body.password ? await argon2.hash(body.password, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 }) : undefined;
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const fields: string[] = [];
      const values: unknown[] = [userId];
      const add = (column: string, value: unknown) => { values.push(value); fields.push(`${column}=$${values.length}`); };
      if (body.username !== undefined) add('username', body.username.trim().toLowerCase());
      if (body.email !== undefined) add('email', body.email?.trim().toLowerCase() || null);
      if (body.phone !== undefined) add('phone', body.phone?.trim() || null);
      if (passwordHash) { add('password_hash', passwordHash); fields.push('password_changed_at=now()'); }
      if (body.status !== undefined) add('status', body.status);
      if (!fields.length && !body.roleIds) throw new UnprocessableEntityException({ code: 'EMPTY_UPDATE', message: 'At least one field is required.' });
      let user: DbRow | undefined;
      if (fields.length) {
        fields.push('updated_at=now()');
        const result = await client.query(`UPDATE users SET ${fields.join(',')} WHERE user_id=$1
          RETURNING user_id,username,email,phone,status,email_verified_at,phone_verified_at,last_login_at,password_changed_at,created_at,updated_at`, values);
        user = result.rows[0];
        if (!user) throw this.userNotFound();
      } else {
        const result = await client.query(`SELECT user_id,username,email,phone,status,email_verified_at,phone_verified_at,last_login_at,password_changed_at,created_at,updated_at
          FROM users WHERE user_id=$1 FOR UPDATE`, [userId]);
        user = result.rows[0];
        if (!user) throw this.userNotFound();
      }
      if (body.roleIds) await this.replaceRoles(client, principal.userId, userId, body.roleIds);
      if ((body.status && body.status !== 'ACTIVE') || body.roleIds) await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now())
        WHERE user_id=$1 AND status='ACTIVE'`, [userId]);
      if (passwordHash) await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now())
        WHERE user_id=$1 AND status='ACTIVE'`, [userId]);
      await this.audit(client, principal.userId, userId, 'ADMIN_USER_UPDATED', context,
        { fields: Object.keys(body).filter((field) => field !== 'password'), passwordChanged: Boolean(passwordHash) });
      await client.query('COMMIT');
      return { data: mapUser(user), requestId: context.correlationId };
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  async setUserStatus(principal: Principal, userId: string, body: AdminSetUserStatusDto, context: Context): Promise<Envelope<unknown>> {
    if (['LOCKED', 'DISABLED'].includes(body.status) && !body.reason?.trim()) {
      throw new UnprocessableEntityException({ code: 'STATUS_REASON_REQUIRED', message: 'A reason is required when locking or disabling an account.' });
    }
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`UPDATE users SET status=$2,updated_at=now() WHERE user_id=$1
        RETURNING user_id,username,email,phone,status,email_verified_at,phone_verified_at,last_login_at,password_changed_at,created_at,updated_at`, [userId, body.status]);
      if (!result.rows[0]) throw this.userNotFound();
      if (body.status !== 'ACTIVE') await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now())
        WHERE user_id=$1 AND status='ACTIVE'`, [userId]);
      await this.audit(client, principal.userId, userId, 'ADMIN_USER_STATUS_CHANGED', context, { status: body.status, reason: body.reason?.trim() ?? null });
      await client.query('COMMIT');
      return { data: mapUser(result.rows[0]), requestId: context.correlationId };
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  async listRoles(query: AdminListQueryDto, context: Context): Promise<Page<unknown>> {
    const values: unknown[] = [];
    const filters: string[] = [];
    if (query.isSystem !== undefined) addFilter(filters, values, 'r.is_system = ?', query.isSystem);
    if (query.keyword) addFilter(filters, values, '(r.role_code ILIKE ? OR r.role_name ILIKE ?)', query.keyword);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const count = await this.db.query(`SELECT COUNT(*)::int AS total FROM roles r ${where}`, values);
    const order = roleSort(query.sort);
    const rows = await this.db.query(`SELECT r.role_id,r.role_code,r.role_name,r.description,r.is_system,r.created_at,r.updated_at,
        COALESCE(array_agg(DISTINCT p.permission_code) FILTER (WHERE p.permission_code IS NOT NULL), ARRAY[]::text[]) AS permissions
      FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.role_id LEFT JOIN permissions p ON p.permission_id=rp.permission_id ${where}
      GROUP BY r.role_id ORDER BY ${order} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, query.size ?? 20, (query.page ?? 0) * (query.size ?? 20)]);
    return page(rows.rows.map(mapRole), query.page ?? 0, query.size ?? 20, Number(count.rows[0]?.total ?? 0), context.correlationId);
  }

  async createRole(principal: Principal, body: AdminCreateRoleDto, key: string | undefined, context: Context): Promise<Envelope<unknown>> {
    const data = await this.idempotent(principal, 'createRole', key, body, async (client) => {
      const result = await client.query(`INSERT INTO roles(role_code,role_name,description,is_system)
        VALUES($1,$2,$3,FALSE) RETURNING role_id,role_code,role_name,description,is_system,created_at,updated_at`,
      [body.roleCode, body.roleName, body.description ?? null]);
      const role = mapRole(result.rows[0]);
      await this.audit(client, principal.userId, null, 'ADMIN_ROLE_CREATED', context, { roleId: result.rows[0].role_id, roleCode: body.roleCode });
      return role;
    });
    return { data, requestId: context.correlationId };
  }

  async getRole(roleId: string, context: Context): Promise<Envelope<unknown>> {
    const result = await this.db.query(`SELECT r.role_id,r.role_code,r.role_name,r.description,r.is_system,r.created_at,r.updated_at,
        COALESCE(array_agg(DISTINCT p.permission_code) FILTER (WHERE p.permission_code IS NOT NULL), ARRAY[]::text[]) AS permissions
      FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.role_id LEFT JOIN permissions p ON p.permission_id=rp.permission_id
      WHERE r.role_id=$1 GROUP BY r.role_id`, [roleId]);
    if (!result.rows[0]) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found.' });
    return { data: mapRole(result.rows[0]), requestId: context.correlationId };
  }

  async updateRole(principal: Principal, roleId: string, body: AdminUpdateRoleDto, context: Context): Promise<Envelope<unknown>> {
    if (!Object.keys(body).length) throw new UnprocessableEntityException({ code: 'EMPTY_UPDATE', message: 'At least one field is required.' });
    const fields: string[] = [];
    const values: unknown[] = [roleId];
    const add = (column: string, value: unknown) => { values.push(value); fields.push(`${column}=$${values.length}`); };
    if (body.roleCode !== undefined) add('role_code', body.roleCode);
    if (body.roleName !== undefined) add('role_name', body.roleName);
    if (body.description !== undefined) add('description', body.description);
    fields.push('updated_at=now()');
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('SELECT is_system FROM roles WHERE role_id=$1 FOR UPDATE', [roleId]);
      if (!current.rowCount) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found.' });
      if (current.rows[0].is_system && (body.roleCode !== undefined || body.roleName !== undefined)) {
        throw new ConflictException({ code: 'SYSTEM_ROLE_IMMUTABLE', message: 'Built-in system role identifiers and names cannot be changed.' });
      }
      const result = await client.query(`UPDATE roles SET ${fields.join(',')} WHERE role_id=$1
        RETURNING role_id,role_code,role_name,description,is_system,created_at,updated_at`, values);
      await this.audit(client, principal.userId, null, 'ADMIN_ROLE_UPDATED', context, { roleId, fields: Object.keys(body) });
      if (body.roleCode !== undefined) await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now())
        WHERE status='ACTIVE' AND user_id IN (SELECT user_id FROM user_roles WHERE role_id=$1)`, [roleId]);
      await client.query('COMMIT');
      return { data: mapRole(result.rows[0]), requestId: context.correlationId };
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  async listPermissions(query: AdminListQueryDto, context: Context): Promise<Page<unknown>> {
    const count = await this.db.query('SELECT COUNT(*)::int AS total FROM permissions');
    const rows = await this.db.query(`SELECT permission_id,permission_code,permission_name,description,created_at
      FROM permissions ORDER BY permission_code LIMIT $1 OFFSET $2`, [query.size ?? 20, (query.page ?? 0) * (query.size ?? 20)]);
    return page(rows.rows.map((row: DbRow) => ({ permissionId: row.permission_id, permissionCode: row.permission_code,
      permissionName: row.permission_name, description: row.description, createdAt: iso(row.created_at) })),
    query.page ?? 0, query.size ?? 20, Number(count.rows[0]?.total ?? 0), context.correlationId);
  }

  async replaceRolePermissions(principal: Principal, roleId: string, body: ReplaceRolePermissionsDto, context: Context): Promise<Envelope<unknown>> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const role = await client.query('SELECT role_id FROM roles WHERE role_id=$1 FOR UPDATE', [roleId]);
      if (!role.rowCount) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found.' });
      await this.assertIdsExist(client, 'permissions', 'permission_id', body.permissionIds, 'PERMISSION_NOT_FOUND');
      await client.query('DELETE FROM role_permissions WHERE role_id=$1', [roleId]);
      for (const permissionId of body.permissionIds) await client.query('INSERT INTO role_permissions(role_id,permission_id) VALUES($1,$2)', [roleId, permissionId]);
      await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now())
        WHERE status='ACTIVE' AND user_id IN (SELECT user_id FROM user_roles WHERE role_id=$1)`, [roleId]);
      await this.audit(client, principal.userId, null, 'ADMIN_ROLE_PERMISSIONS_REPLACED', context, { roleId, permissionCount: body.permissionIds.length });
      await client.query('COMMIT');
      return { data: { updated: true }, requestId: context.correlationId };
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  async replaceUserRoles(principal: Principal, userId: string, body: ReplaceUserRolesDto, context: Context): Promise<Envelope<unknown>> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const user = await client.query('SELECT user_id FROM users WHERE user_id=$1 FOR UPDATE', [userId]);
      if (!user.rowCount) throw this.userNotFound();
      await this.replaceRoles(client, principal.userId, userId, body.roleIds);
      await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now())
        WHERE user_id=$1 AND status='ACTIVE'`, [userId]);
      await this.audit(client, principal.userId, userId, 'ADMIN_USER_ROLES_REPLACED', context, { roleCount: body.roleIds.length });
      await client.query('COMMIT');
      return { data: { updated: true }, requestId: context.correlationId };
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  async listDataScopes(context: Context): Promise<Envelope<unknown[]>> {
    return { data: [
      { scopeType: 'SELF', requiresScopeId: false, description: 'Chủ thể chỉ truy cập resource đã liên kết với chính mình.' },
      { scopeType: 'ASSIGNED', requiresScopeId: true, description: 'Bác sĩ chỉ truy cập resource được phân công.' },
      { scopeType: 'BRANCH', requiresScopeId: true, description: 'Nhân viên tiếp đón chỉ truy cập resource thuộc chi nhánh được cấp.' },
      { scopeType: 'GLOBAL', requiresScopeId: false, description: 'Truy cập toàn cục theo permission được cấp.' },
    ], requestId: context.correlationId };
  }

  async replaceUserScopes(principal: Principal, userId: string, body: ReplaceUserScopesDto, context: Context): Promise<Envelope<unknown>> {
    for (const assignment of body.assignments) {
      if ((assignment.scopeType === 'BRANCH' || assignment.scopeType === 'ASSIGNED') && !assignment.scopeId) {
        throw new UnprocessableEntityException({ code: 'SCOPE_ID_REQUIRED', message: `${assignment.scopeType} scope requires a real scopeId.` });
      }
      if (['SELF', 'GLOBAL'].includes(assignment.scopeType) && assignment.scopeId) {
        throw new UnprocessableEntityException({ code: 'SCOPE_ID_NOT_ALLOWED', message: `${assignment.scopeType} scope must not include a scopeId.` });
      }
      if (assignment.expiresAt && Date.parse(assignment.expiresAt) <= Date.now()) {
        throw new UnprocessableEntityException({ code: 'SCOPE_EXPIRY_MUST_BE_FUTURE', message: 'Scope expiry must be in the future.' });
      }
    }
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const user = await client.query('SELECT user_id FROM users WHERE user_id=$1 FOR UPDATE', [userId]);
      if (!user.rowCount) throw this.userNotFound();
      const roles = await client.query(`SELECT r.role_id,r.role_code FROM user_roles ur
        JOIN roles r ON r.role_id=ur.role_id WHERE ur.user_id=$1`, [userId]);
      const rolesById = new Map(roles.rows.map((row: DbRow) => [row.role_id as string, row.role_code as string]));
      if (body.assignments.some((assignment) => !rolesById.has(assignment.roleId))) {
        throw new UnprocessableEntityException({ code: 'ROLE_NOT_ASSIGNED', message: 'Each scope assignment must reference a role currently assigned to the user.' });
      }
      const requiredScopeByRole: Record<string, string> = { PATIENT: 'SELF', DOCTOR: 'ASSIGNED', RECEPTIONIST: 'BRANCH', ADMIN: 'GLOBAL' };
      if (body.assignments.some((assignment) => requiredScopeByRole[rolesById.get(assignment.roleId) ?? '']
        && requiredScopeByRole[rolesById.get(assignment.roleId) ?? ''] !== assignment.scopeType)) {
        throw new UnprocessableEntityException({ code: 'ROLE_SCOPE_MISMATCH', message: 'Scope type must match the assigned system role.' });
      }
      await client.query('DELETE FROM user_role_scopes WHERE user_id=$1', [userId]);
      for (const assignment of body.assignments) {
        await client.query(`INSERT INTO user_role_scopes(user_id,role_id,scope_type,scope_id,granted_by,expires_at)
          VALUES($1,$2,$3,$4,$5,$6)`, [userId, assignment.roleId, assignment.scopeType, assignment.scopeId ?? null,
          principal.userId, assignment.expiresAt ?? null]);
      }
      await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now())
        WHERE user_id=$1 AND status='ACTIVE'`, [userId]);
      await this.audit(client, principal.userId, userId, 'ADMIN_USER_SCOPES_REPLACED', context, { assignmentCount: body.assignments.length });
      await client.query('COMMIT');
      return { data: { updated: true }, requestId: context.correlationId };
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  async listUserSessions(userId: string, query: AdminListQueryDto, context: Context): Promise<Page<unknown>> {
    const user = await this.db.query('SELECT 1 FROM users WHERE user_id=$1', [userId]);
    if (!user.rowCount) throw this.userNotFound();
    const count = await this.db.query('SELECT COUNT(*)::int AS total FROM user_sessions WHERE user_id=$1', [userId]);
    const rows = await this.db.query(`SELECT session_id,user_id,status,ip_address::text AS ip_address,user_agent,expires_at,revoked_at,created_at
      FROM user_sessions WHERE user_id=$1 ORDER BY created_at DESC,session_id LIMIT $2 OFFSET $3`,
    [userId, query.size ?? 20, (query.page ?? 0) * (query.size ?? 20)]);
    return page(rows.rows.map((row: DbRow) => ({ sessionId: row.session_id, userId: row.user_id, status: row.status,
      ipAddress: row.ip_address, userAgent: row.user_agent, expiresAt: iso(row.expires_at),
      revokedAt: row.revoked_at ? iso(row.revoked_at) : null, createdAt: iso(row.created_at) })),
    query.page ?? 0, query.size ?? 20, Number(count.rows[0]?.total ?? 0), context.correlationId);
  }

  async revokeSession(principal: Principal, sessionId: string, context: Context): Promise<void> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const session = await client.query('SELECT user_id,status FROM user_sessions WHERE session_id=$1 FOR UPDATE', [sessionId]);
      if (!session.rowCount) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Session not found.' });
      await client.query(`UPDATE user_sessions SET status='REVOKED',revoked_at=COALESCE(revoked_at,now()) WHERE session_id=$1 AND status='ACTIVE'`, [sessionId]);
      await this.audit(client, principal.userId, session.rows[0].user_id, 'ADMIN_SESSION_REVOKED', context, { sessionId });
      await client.query('COMMIT');
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  async listIdentityAuditLogs(query: IdentityAuditQueryDto, context: Context): Promise<Page<unknown>> {
    validateRange(query.from, query.to);
    const filters: string[] = [];
    const values: unknown[] = [];
    addFilter(filters, values, 'action_code = ?', query.actionCode);
    addFilter(filters, values, 'actor_user_id = ?::uuid', query.actorUserId);
    addFilter(filters, values, 'target_user_id = ?::uuid', query.targetUserId);
    addFilter(filters, values, 'occurred_at >= ?::timestamptz', query.from);
    addFilter(filters, values, 'occurred_at <= ?::timestamptz', query.to);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const count = await this.db.query(`SELECT COUNT(*)::int AS total FROM identity_audit_logs ${where}`, values);
    const rows = await this.db.query(`SELECT audit_id,actor_user_id,target_user_id,action_code,outcome,ip_address::text AS ip_address,occurred_at
      FROM identity_audit_logs ${where} ORDER BY occurred_at DESC,audit_id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, query.size ?? 20, (query.page ?? 0) * (query.size ?? 20)]);
    return page(rows.rows.map((row: DbRow) => ({ auditId: Number(row.audit_id), actorUserId: row.actor_user_id,
      targetUserId: row.target_user_id, actionCode: row.action_code, outcome: row.outcome,
      ipAddress: row.ip_address, occurredAt: iso(row.occurred_at) })),
    query.page ?? 0, query.size ?? 20, Number(count.rows[0]?.total ?? 0), context.correlationId);
  }

  private async replaceRoles(client: PoolClient, actorUserId: string, userId: string, roleIds: string[]): Promise<void> {
    await this.assertIdsExist(client, 'roles', 'role_id', roleIds, 'ROLE_NOT_FOUND');
    await client.query('DELETE FROM user_roles WHERE user_id=$1', [userId]);
    for (const roleId of roleIds) await client.query('INSERT INTO user_roles(user_id,role_id,granted_by) VALUES($1,$2,$3)', [userId, roleId, actorUserId]);
  }

  private async assertIdsExist(client: PoolClient, table: 'roles' | 'permissions', column: 'role_id' | 'permission_id', ids: string[], code: string): Promise<void> {
    if (!ids.length) return;
    const result = await client.query(`SELECT ${column} FROM ${table} WHERE ${column}=ANY($1::uuid[])`, [ids]);
    if (result.rowCount !== ids.length) throw new UnprocessableEntityException({ code, message: 'One or more referenced records do not exist.' });
  }

  private async audit(client: PoolClient, actor: string, target: string | null, action: string, context: Context, metadata: Record<string, unknown>): Promise<void> {
    await client.query(`INSERT INTO identity_audit_logs(actor_user_id,target_user_id,action_code,outcome,ip_address,metadata)
      VALUES($1,$2,$3,'SUCCESS',$4::inet,$5::jsonb)`, [actor, target, action, context.ipAddress ?? null, JSON.stringify(metadata)]);
  }

  private requireGlobal(principal: Principal, permission: string, required?: number | boolean): void {
    if (required === undefined || required === false) return;
    if (!principal.grants?.some((grant) => grant.permission === permission && grant.scope === 'GLOBAL')) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: `The ${permission} permission with GLOBAL scope is required.` });
    }
  }

  private async idempotent<T>(principal: Principal, operation: string, key: string | undefined, input: unknown,
    work: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!key || key.length > 120) throw new HttpException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header is required.' }, 400);
    const encryption = this.idempotencyEncryptionKey();
    const requestHash = createHash('sha256').update(canonical(input)).digest('hex');
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM idempotency_records WHERE principal_key=$1 AND operation_scope=$2 AND idempotency_key=$3 AND expires_at<=now()`,
        [principal.userId, operation, key]);
      await client.query(`INSERT INTO idempotency_records(principal_key,operation_scope,idempotency_key,request_hash)
        VALUES($1,$2,$3,$4) ON CONFLICT(principal_key,operation_scope,idempotency_key) DO NOTHING`, [principal.userId, operation, key, requestHash]);
      const existing = await client.query(`SELECT * FROM idempotency_records
        WHERE principal_key=$1 AND operation_scope=$2 AND idempotency_key=$3 FOR UPDATE`, [principal.userId, operation, key]);
      const record = existing.rows[0];
      if (!record) throw new ServiceUnavailableException({ code: 'IDEMPOTENCY_UNAVAILABLE', message: 'The request could not be reserved.' });
      if (record.request_hash !== requestHash) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'Idempotency-Key was used with a different request.' });
      if (record.state === 'COMPLETED' && record.response_body_encrypted) {
        const replay = this.decryptReplay(record.response_body_encrypted, encryption.key);
        await client.query('COMMIT');
        return replay as T;
      }
      const result = await work(client);
      await client.query(`UPDATE idempotency_records SET state='COMPLETED',response_status=201,response_body_encrypted=$4,
        response_key_version=$5,completed_at=now(),updated_at=now()
        WHERE principal_key=$1 AND operation_scope=$2 AND idempotency_key=$3`,
      [principal.userId, operation, key, this.encryptReplay(result, encryption.key), encryption.version]);
      await client.query('COMMIT');
      return result;
    } catch (error) { await rollback(client); throw mapConflict(error); } finally { client.release(); }
  }

  private idempotencyEncryptionKey(): { key: Buffer; version: string } {
    const encoded = this.config.get<string>('IDEMPOTENCY_ENCRYPTION_KEY');
    const key = encoded ? Buffer.from(encoded, 'base64') : Buffer.alloc(0);
    if (key.length !== 32) throw new ServiceUnavailableException({ code: 'IDEMPOTENCY_ENCRYPTION_NOT_CONFIGURED', message: 'Idempotency replay encryption is not configured.' });
    return { key, version: this.config.get<string>('IDEMPOTENCY_ENCRYPTION_KEY_VERSION') ?? 'v1' };
  }

  private encryptReplay(value: unknown, key: Buffer): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  }

  private decryptReplay(value: Buffer, key: Buffer): unknown {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8'));
    } catch { throw new ServiceUnavailableException({ code: 'IDEMPOTENCY_REPLAY_UNAVAILABLE', message: 'The original response cannot be replayed.' }); }
  }

  private userNotFound(): NotFoundException { return new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' }); }
}

function addFilter(where: string[], values: unknown[], template: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return;
  if (template.includes('?') && (template.match(/\?/g)?.length ?? 0) > 1) {
    const next = values.length + 1;
    values.push(`%${String(value).trim()}%`, `%${String(value).trim()}%`);
    where.push(template.replace('?', `$${next}`).replace('?', `$${next + 1}`));
    return;
  }
  values.push(value);
  where.push(template.replace('?', `$${values.length}`));
}

function page<T>(data: T[], pageNumber: number, size: number, totalElements: number, requestId: string): Page<T> {
  return { data, meta: { page: pageNumber, size, totalElements, totalPages: Math.ceil(totalElements / size) }, requestId };
}

function mapUser(row: DbRow): Record<string, unknown> {
  return { userId: row.user_id, username: row.username, email: row.email, phone: row.phone, status: row.status,
    emailVerifiedAt: row.email_verified_at ? iso(row.email_verified_at) : null,
    phoneVerifiedAt: row.phone_verified_at ? iso(row.phone_verified_at) : null,
    lastLoginAt: row.last_login_at ? iso(row.last_login_at) : null,
    passwordChangedAt: row.password_changed_at ? iso(row.password_changed_at) : null,
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at), roles: row.roles ?? [],
    dataScopes: row.data_scopes ?? [] };
}

function mapRole(row: DbRow): Record<string, unknown> {
  return { roleId: row.role_id, roleCode: row.role_code, roleName: row.role_name, description: row.description,
    isSystem: row.is_system, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at), permissions: row.permissions ?? [] };
}

function userSort(sort?: string): string {
  const [field, direction] = (sort ?? 'createdAt:desc').split(':');
  const column = ({ username: 'u.username', createdAt: 'u.created_at', lastLoginAt: 'u.last_login_at' } as Record<string, string>)[field] ?? 'u.created_at';
  return `${column} ${direction?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC'},u.user_id`;
}

function roleSort(sort?: string): string {
  const [field, direction] = (sort ?? 'createdAt:desc').split(':');
  const column = ({ roleCode: 'r.role_code', roleName: 'r.role_name', createdAt: 'r.created_at' } as Record<string, string>)[field] ?? 'r.created_at';
  return `${column} ${direction?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC'},r.role_id`;
}

function iso(value: Date | string): string { return new Date(value).toISOString(); }

function validateRange(from?: string, to?: string): void {
  if (from && to && Date.parse(from) > Date.parse(to)) throw new HttpException({ code: 'INVALID_DATE_RANGE', message: 'The start of the date range must be before its end.' }, 400);
}

async function rollback(client: PoolClient): Promise<void> { await client.query('ROLLBACK').catch(() => undefined); }

function mapConflict(error: unknown): unknown {
  if ((error as { code?: string })?.code === '23505') return new ConflictException({ code: 'RESOURCE_ALREADY_EXISTS', message: 'A resource with a unique value already exists.' });
  if ((error as { code?: string })?.code === '23503') return new UnprocessableEntityException({ code: 'INVALID_REFERENCE', message: 'A referenced record does not exist.' });
  return error;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}
