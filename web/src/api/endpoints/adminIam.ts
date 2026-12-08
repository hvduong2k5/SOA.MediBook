import { apiClient } from '@/api/client';
import type {
  IamUserRecord,
  IamUserSession,
  IamUserStatus,
  IdentityAuditLog,
} from '@/api/types';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';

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

export const adminIamApi = {
  listUsers(params?: ListUsersParams): Promise<DataEnvelope<PaginatedResponse<IamUserRecord>>> {
    const qs = new URLSearchParams();
    if (params?.keyword) qs.set('keyword', params.keyword);
    if (params?.roleCode) qs.set('roleCode', params.roleCode);
    if (params?.status) qs.set('status', params.status);
    if (params?.page !== undefined) qs.set('page', String(params.page));
    if (params?.size !== undefined) qs.set('size', String(params.size));
    const suffix = qs.toString();
    return apiClient.get<DataEnvelope<PaginatedResponse<IamUserRecord>>>(
      `/api/v1/admin/users${suffix ? `?${suffix}` : ''}`,
    );
  },

  getUser(userId: string): Promise<DataEnvelope<IamUserRecord>> {
    return apiClient.get<DataEnvelope<IamUserRecord>>(`/api/v1/admin/users/${userId}`);
  },

  setUserStatus(
    userId: string,
    payload: { status: IamUserStatus; reason?: string },
  ): Promise<DataEnvelope<IamUserRecord>> {
    return apiClient.patch<DataEnvelope<IamUserRecord>>(
      `/api/v1/admin/users/${userId}/status`,
      payload,
    );
  },

  listUserSessions(userId: string): Promise<DataEnvelope<PaginatedResponse<IamUserSession>>> {
    return apiClient.get<DataEnvelope<PaginatedResponse<IamUserSession>>>(
      `/api/v1/admin/users/${userId}/sessions`,
    );
  },

  revokeSession(sessionId: string): Promise<void> {
    return apiClient.delete<void>(`/api/v1/admin/sessions/${sessionId}`);
  },

  listIdentityAuditLogs(
    params?: ListIdentityAuditLogsParams,
  ): Promise<DataEnvelope<PaginatedResponse<IdentityAuditLog>>> {
    const qs = new URLSearchParams();
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.action) qs.set('action', params.action);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString();
    return apiClient.get<DataEnvelope<PaginatedResponse<IdentityAuditLog>>>(
      `/api/v1/admin/identity-audit-logs${suffix ? `?${suffix}` : ''}`,
    );
  },
};
