import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  AppNotification,
  NotificationPreferences,
  UpdateNotificationPreferencesRequest,
} from '@/api/types';

export const notificationsApi = {
  listMyNotifications(params?: {
    page?: number;
    pageSize?: number;
    isRead?: boolean;
  }): Promise<PaginatedResponse<AppNotification>> {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    if (params?.isRead !== undefined) search.set('isRead', String(params.isRead));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<AppNotification>>(
      `/api/v1/notifications${qs ? `?${qs}` : ''}`,
    );
  },

  getMyNotification(notificationId: string): Promise<DataEnvelope<AppNotification>> {
    return apiClient.get<DataEnvelope<AppNotification>>(
      `/api/v1/notifications/${encodeURIComponent(notificationId)}`,
    );
  },

  markNotificationRead(
    notificationId: string,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<AppNotification>> {
    return apiClient.post<DataEnvelope<AppNotification>>(
      `/api/v1/notifications/${encodeURIComponent(notificationId)}/read`,
      undefined,
      { idempotencyKey },
    );
  },

  markAllNotificationsRead(idempotencyKey = generateUuid()): Promise<void> {
    return apiClient.post<void>('/api/v1/notifications/read-all', undefined, { idempotencyKey });
  },

  getMyPreferences(): Promise<DataEnvelope<NotificationPreferences>> {
    return apiClient.get<DataEnvelope<NotificationPreferences>>(
      '/api/v1/notification-preferences/me',
    );
  },

  replaceMyPreferences(
    payload: UpdateNotificationPreferencesRequest,
  ): Promise<DataEnvelope<NotificationPreferences>> {
    return apiClient.put<DataEnvelope<NotificationPreferences>>(
      '/api/v1/notification-preferences/me',
      payload,
    );
  },
};
