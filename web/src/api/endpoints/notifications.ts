import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  AppNotification,
  MarkAllReadEnvelope,
  NotificationDto,
  NotificationEnvelope,
  NotificationPreferences,
  PagedNotificationsEnvelope,
  UpdateNotificationPreferencesRequest,
} from '@/api/types';

function mapNotification(dto: NotificationDto): AppNotification {
  return {
    id: dto.notificationId,
    type: dto.notificationType,
    title: dto.title,
    message: dto.body,
    deepLink: dto.deepLink,
    isRead: dto.readAt != null,
    createdAt: dto.createdAt,
  };
}

export const notificationsApi = {
  /** UI pages are 1-based; the Reminder contract is 0-based. */
  async listMyNotifications(params?: {
    page?: number;
    pageSize?: number;
    unreadOnly?: boolean;
    notificationType?: string;
  }): Promise<PaginatedResponse<AppNotification>> {
    const search = new URLSearchParams();
    if (params?.page !== undefined) search.set('page', String(Math.max(0, params.page - 1)));
    if (params?.pageSize !== undefined) search.set('pageSize', String(params.pageSize));
    if (params?.unreadOnly !== undefined) search.set('unreadOnly', String(params.unreadOnly));
    if (params?.notificationType) search.set('notificationType', params.notificationType);
    const qs = search.toString();
    const res = await apiClient.get<PagedNotificationsEnvelope>(
      `/api/v1/notifications${qs ? `?${qs}` : ''}`,
    );
    return {
      items: res.data.items.map(mapNotification),
      page: res.data.page + 1,
      pageSize: res.data.pageSize,
      total: res.data.total,
    };
  },

  async getMyNotification(notificationId: string): Promise<DataEnvelope<AppNotification>> {
    const res = await apiClient.get<NotificationEnvelope>(
      `/api/v1/notifications/${encodeURIComponent(notificationId)}`,
    );
    return { data: mapNotification(res.data), requestId: res.requestId };
  },

  async markNotificationRead(
    notificationId: string,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<AppNotification>> {
    const res = await apiClient.post<NotificationEnvelope>(
      `/api/v1/notifications/${encodeURIComponent(notificationId)}/read`,
      undefined,
      { idempotencyKey },
    );
    return { data: mapNotification(res.data), requestId: res.requestId };
  },

  async markAllNotificationsRead(
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<{ updatedCount: number }>> {
    const res = await apiClient.post<MarkAllReadEnvelope>(
      '/api/v1/notifications/read-all',
      undefined,
      { idempotencyKey },
    );
    return { data: res.data, requestId: res.requestId };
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
