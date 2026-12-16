import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { IamDataScope, IamUserRecord, IamUserSession, IamUserStatus, IdentityAuditLog, UserRole } from '@/api/types';
import type { DataEnvelope, PageMeta, PaginatedResponse } from '@/types/common';

export interface ListUsersParams {
  keyword?: string;
  roleCode?: string;
  status?: string;
  page?: number;
  size?: number;
}

export interface ListIdentityAuditLogsParams {
  userId?: string;
  action?: string;
  from?: string;
  to?: string;
}

export interface IamRoleRecord {
  roleId: string;
  roleCode: string;
  roleName: string;
  description?: string | null;
  isSystem?: boolean;
  permissions: string[];
}

/**
 * Identity admin endpoints return contract Page envelopes (`{ data: [...], meta }`)
 * with raw field names, while MSW fixtures return FE-shaped pages. Normalize both
 * shapes (and the mock's flat `{ items, ... }`) into PaginatedResponse here so
 * pages never depend on which backend is serving.
 */
function normalizePage<T>(
  res: unknown,
  mapItem: (raw: Record<string, unknown>) => T,
): DataEnvelope<PaginatedResponse<T>> {
  const envelope = (res ?? {}) as Record<string, unknown>;
  const rawData = envelope.data;
  const rawItems: unknown[] = Array.isArray(rawData)
    ? rawData
    : Array.isArray((rawData as { items?: unknown })?.items)
      ? ((rawData as { items: unknown[] }).items)
      : Array.isArray(envelope.items)
        ? (envelope.items as unknown[])
        : [];
  const meta = (envelope.meta ?? (rawData as { meta?: Partial<PageMeta> })?.meta ?? {}) as Partial<PageMeta>;
  const flat = rawData as PaginatedResponse<unknown> | undefined;
  const flatTop = envelope as unknown as PaginatedResponse<unknown>;
  return {
    data: {
      items: rawItems.map((item) => mapItem(item as Record<string, unknown>)),
      page: meta.page ?? flat?.page ?? flatTop.page ?? 0,
      pageSize: meta.size ?? flat?.pageSize ?? flatTop.pageSize ?? rawItems.length,
      total: meta.totalElements ?? flat?.total ?? flatTop.total ?? rawItems.length,
    },
    requestId: typeof envelope.requestId === 'string' ? envelope.requestId : undefined,
  };
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function deriveDataScope(roles: string[]): IamDataScope {
  if (roles.includes('ADMIN')) return 'GLOBAL';
  if (roles.includes('DOCTOR')) return 'ASSIGNED';
  if (roles.includes('RECEPTIONIST')) return 'BRANCH';
  return 'SELF';
}

function mapIamUser(raw: Record<string, unknown>): IamUserRecord {
  const roles = asStringArray(raw.roles).filter((r) =>
    ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'].includes(r),
  ) as UserRole[];
  const email = typeof raw.email === 'string' ? raw.email : '';
  return {
    userId: String(raw.userId ?? ''),
    username: typeof raw.username === 'string' ? raw.username : '',
    email,
    fullName:
      typeof raw.fullName === 'string' && raw.fullName
        ? raw.fullName
        : typeof raw.username === 'string' && raw.username
          ? raw.username
          : email.split('@')[0] ?? '',
    phone: typeof raw.phone === 'string' ? raw.phone : null,
    roles,
    dataScope: (typeof raw.dataScope === 'string' ? raw.dataScope : deriveDataScope(roles)) as IamDataScope,
    dataScopes: Array.isArray(raw.dataScopes)
      ? raw.dataScopes
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .map((s) => ({
            roleCode: typeof s.roleCode === 'string' ? s.roleCode : undefined,
            scopeType: (typeof s.scopeType === 'string' ? s.scopeType : 'SELF') as IamDataScope,
            scopeId: typeof s.scopeId === 'string' ? s.scopeId : null,
          }))
      : [],
    permissions: [...asStringArray(raw.permissions), ...asStringArray(raw.perms)],
    status: (typeof raw.status === 'string' ? raw.status : 'PENDING') as IamUserStatus,
    lastLoginAt: typeof raw.lastLoginAt === 'string' ? raw.lastLoginAt : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

function mapIamSession(raw: Record<string, unknown>): IamUserSession {
  return {
    sessionId: String(raw.sessionId ?? ''),
    userId: String(raw.userId ?? ''),
    clientLabel:
      typeof raw.clientLabel === 'string' && raw.clientLabel
        ? raw.clientLabel
        : typeof raw.userAgent === 'string' && raw.userAgent
          ? raw.userAgent
          : 'Thiết bị không xác định',
    ipMasked:
      typeof raw.ipMasked === 'string' && raw.ipMasked
        ? raw.ipMasked
        : typeof raw.ipAddress === 'string'
          ? raw.ipAddress
          : '—',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    lastActiveAt:
      typeof raw.lastActiveAt === 'string'
        ? raw.lastActiveAt
        : typeof raw.createdAt === 'string'
          ? raw.createdAt
          : '',
    status: (raw.status === 'REVOKED' ? 'REVOKED' : 'ACTIVE') as IamUserSession['status'],
  };
}

function mapIdentityAuditLog(raw: Record<string, unknown>): IdentityAuditLog {
  const action = String(raw.action ?? raw.actionCode ?? '');
  const outcome = typeof raw.outcome === 'string' ? raw.outcome : '';
  return {
    id: String(raw.id ?? raw.auditId ?? ''),
    occurredAt: typeof raw.occurredAt === 'string' ? raw.occurredAt : '',
    actorUserId: String(raw.actorUserId ?? ''),
    actorEmail:
      typeof raw.actorEmail === 'string' && raw.actorEmail ? raw.actorEmail : String(raw.actorUserId ?? ''),
    targetUserId: typeof raw.targetUserId === 'string' ? raw.targetUserId : undefined,
    targetEmail:
      typeof raw.targetEmail === 'string' && raw.targetEmail
        ? raw.targetEmail
        : typeof raw.targetUserId === 'string'
          ? raw.targetUserId
          : undefined,
    action: action as IdentityAuditLog['action'],
    detail:
      typeof raw.detail === 'string' && raw.detail
        ? raw.detail
        : [action, outcome].filter(Boolean).join(' · '),
  };
}

function mapIamRole(raw: Record<string, unknown>): IamRoleRecord {
  return {
    roleId: String(raw.roleId ?? ''),
    roleCode: String(raw.roleCode ?? ''),
    roleName: typeof raw.roleName === 'string' ? raw.roleName : String(raw.roleCode ?? ''),
    description: typeof raw.description === 'string' ? raw.description : null,
    isSystem: typeof raw.isSystem === 'boolean' ? raw.isSystem : undefined,
    permissions: asStringArray(raw.permissions),
  };
}

export interface IamScopeAssignment {
  roleId: string;
  scopeType: IamDataScope;
  scopeId?: string | null;
  expiresAt?: string;
}

export interface CreateIamUserInput {
  username: string;
  email?: string;
  phone?: string;
  status?: IamUserStatus;
  password?: string;
  roleIds?: string[];
}

export interface UpdateIamUserInput {
  username?: string;
  email?: string;
  phone?: string;
  password?: string;
  roleIds?: string[];
}

export const adminIamApi = {
  async listUsers(params?: ListUsersParams): Promise<DataEnvelope<PaginatedResponse<IamUserRecord>>> {
    const qs = new URLSearchParams();
    if (params?.keyword) qs.set('keyword', params.keyword);
    if (params?.roleCode) qs.set('roleCode', params.roleCode);
    if (params?.status) qs.set('status', params.status);
    if (params?.page !== undefined) qs.set('page', String(params.page));
    if (params?.size !== undefined) qs.set('size', String(params.size));
    const suffix = qs.toString();
    const res = await apiClient.get<unknown>(`/api/v1/admin/users${suffix ? `?${suffix}` : ''}`);
    return normalizePage(res, mapIamUser);
  },

  async getUser(userId: string): Promise<DataEnvelope<IamUserRecord>> {
    const res = await apiClient.get<DataEnvelope<Record<string, unknown>>>(`/api/v1/admin/users/${userId}`);
    return { data: mapIamUser(res.data ?? {}), requestId: res.requestId };
  },

  async createUser(
    input: CreateIamUserInput,
    idempotencyKey: string = generateUuid(),
  ): Promise<DataEnvelope<IamUserRecord>> {
    const res = await apiClient.post<DataEnvelope<Record<string, unknown>>>(
      '/api/v1/admin/users',
      input,
      { idempotencyKey },
    );
    return { data: mapIamUser(res.data ?? {}), requestId: res.requestId };
  },

  async updateUser(
    userId: string,
    patch: UpdateIamUserInput,
  ): Promise<DataEnvelope<IamUserRecord>> {
    const res = await apiClient.patch<DataEnvelope<Record<string, unknown>>>(
      `/api/v1/admin/users/${userId}`,
      patch,
    );
    return { data: mapIamUser(res.data ?? {}), requestId: res.requestId };
  },

  async setUserStatus(
    userId: string,
    payload: { status: IamUserStatus; reason?: string },
  ): Promise<DataEnvelope<IamUserRecord>> {
    const res = await apiClient.patch<DataEnvelope<Record<string, unknown>>>(
      `/api/v1/admin/users/${userId}/status`,
      payload,
    );
    return { data: mapIamUser(res.data ?? {}), requestId: res.requestId };
  },

  async replaceUserRoles(
    userId: string,
    roleIds: string[],
  ): Promise<DataEnvelope<{ updated: boolean }>> {
    return apiClient.put<DataEnvelope<{ updated: boolean }>>(
      `/api/v1/admin/users/${userId}/roles`,
      { roleIds },
    );
  },

  async replaceUserDataScopes(
    userId: string,
    assignments: IamScopeAssignment[],
  ): Promise<DataEnvelope<{ updated: boolean }>> {
    return apiClient.put<DataEnvelope<{ updated: boolean }>>(
      `/api/v1/admin/users/${userId}/data-scopes`,
      { assignments },
    );
  },

  async listUserSessions(userId: string): Promise<DataEnvelope<PaginatedResponse<IamUserSession>>> {
    const res = await apiClient.get<unknown>(`/api/v1/admin/users/${userId}/sessions`);
    return normalizePage(res, mapIamSession);
  },

  revokeSession(sessionId: string): Promise<void> {
    return apiClient.delete<void>(`/api/v1/admin/sessions/${sessionId}`);
  },

  async listIdentityAuditLogs(
    params?: ListIdentityAuditLogsParams,
  ): Promise<DataEnvelope<PaginatedResponse<IdentityAuditLog>>> {
    const qs = new URLSearchParams();
    // Identity query DTO uses targetUserId/actionCode (not userId/action).
    if (params?.userId) qs.set('targetUserId', params.userId);
    if (params?.action) qs.set('actionCode', params.action);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString();
    const res = await apiClient.get<unknown>(`/api/v1/admin/identity-audit-logs${suffix ? `?${suffix}` : ''}`);
    return normalizePage(res, mapIdentityAuditLog);
  },

  async listRoles(params?: { page?: number; size?: number }): Promise<DataEnvelope<PaginatedResponse<IamRoleRecord>>> {
    const qs = new URLSearchParams();
    if (params?.page !== undefined) qs.set('page', String(params.page));
    if (params?.size !== undefined) qs.set('size', String(params.size));
    const suffix = qs.toString();
    const res = await apiClient.get<unknown>(`/api/v1/admin/roles${suffix ? `?${suffix}` : ''}`);
    return normalizePage(res, mapIamRole);
  },
};
