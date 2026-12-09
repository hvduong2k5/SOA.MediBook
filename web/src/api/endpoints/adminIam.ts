import { apiClient } from '@/api/client';
import type {
  IamUserRecord,
  IamUserStatus,
} from '@/api/types';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';

export interface ListUsersParams {
  keyword?: string;
  roleCode?: string;
  status?: string;
  page?: number;
  size?: number;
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

};
