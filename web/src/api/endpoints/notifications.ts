import { apiClient } from '@/api/client';
import type { PaginatedResponse } from '@/types/common';
import type { AppNotification } from '@/api/types';

export const notificationsApi = {
  listMyNotifications(params?: {
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<AppNotification>> {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<AppNotification>>(
      `/api/v1/notifications${qs ? `?${qs}` : ''}`,
    );
  },
};
