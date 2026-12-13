import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type {
  NotificationAuditLog,
  NotificationChannelConfig,
  NotificationChannelType,
  NotificationDeliveryLog,
  NotificationTemplateConfig,
  ReminderAttempt,
  ReminderJob,
} from '@/api/types';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';

function toQuery(params?: Record<string, string | undefined>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export const adminNotificationsApi = {
  listNotificationChannels(): Promise<PaginatedResponse<NotificationChannelConfig>> {
    return apiClient.get<PaginatedResponse<NotificationChannelConfig>>(
      '/api/v1/admin/notification-channels',
    );
  },

  createNotificationChannel(
    body: {
      channelType: NotificationChannelType;
      name: string;
      providerLabel: string;
      enabled?: boolean;
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<NotificationChannelConfig>> {
    return apiClient.post<DataEnvelope<NotificationChannelConfig>>(
      '/api/v1/admin/notification-channels',
      body,
      { idempotencyKey },
    );
  },

  updateNotificationChannel(
    notificationChannelId: string,
    body: Partial<{ name: string; providerLabel: string }>,
  ): Promise<DataEnvelope<NotificationChannelConfig>> {
    return apiClient.patch<DataEnvelope<NotificationChannelConfig>>(
      `/api/v1/admin/notification-channels/${encodeURIComponent(notificationChannelId)}`,
      body,
    );
  },

  setNotificationChannelEnabled(
    notificationChannelId: string,
    enabled: boolean,
  ): Promise<DataEnvelope<NotificationChannelConfig>> {
    return apiClient.patch<DataEnvelope<NotificationChannelConfig>>(
      `/api/v1/admin/notification-channels/${encodeURIComponent(notificationChannelId)}`,
      { isActive: enabled },
    );
  },

  listNotificationTemplates(): Promise<PaginatedResponse<NotificationTemplateConfig>> {
    return apiClient.get<PaginatedResponse<NotificationTemplateConfig>>(
      '/api/v1/admin/notification-templates',
    );
  },

  createNotificationTemplate(
    body: {
      code: string;
      name: string;
      channelType: NotificationChannelType;
      bodyTemplate: string;
      variables?: string[];
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<NotificationTemplateConfig>> {
    return apiClient.post<DataEnvelope<NotificationTemplateConfig>>(
      '/api/v1/admin/notification-templates',
      body,
      { idempotencyKey },
    );
  },

  updateNotificationTemplate(
    notificationTemplateId: string,
    body: Partial<{ name: string; channelType: NotificationChannelType; bodyTemplate: string }>,
  ): Promise<DataEnvelope<NotificationTemplateConfig>> {
    return apiClient.patch<DataEnvelope<NotificationTemplateConfig>>(
      `/api/v1/admin/notification-templates/${encodeURIComponent(notificationTemplateId)}`,
      body,
    );
  },

  changeNotificationTemplateStatus(
    notificationTemplateId: string,
    status: 'ACTIVE' | 'INACTIVE',
  ): Promise<DataEnvelope<NotificationTemplateConfig>> {
    return apiClient.patch<DataEnvelope<NotificationTemplateConfig>>(
      `/api/v1/admin/notification-templates/${encodeURIComponent(notificationTemplateId)}`,
      { isActive: status === 'ACTIVE' },
    );
  },

  listReminderJobs(): Promise<PaginatedResponse<ReminderJob>> {
    return apiClient.get<PaginatedResponse<ReminderJob>>('/api/v1/admin/reminder/jobs');
  },

  listReminderAttempts(reminderJobId: string): Promise<PaginatedResponse<ReminderAttempt>> {
    return apiClient.get<PaginatedResponse<ReminderAttempt>>(
      `/api/v1/admin/reminder/jobs/${encodeURIComponent(reminderJobId)}/attempts`,
    );
  },

  async listNotificationDeliveryLogs(
    notificationId: string,
  ): Promise<PaginatedResponse<NotificationDeliveryLog>> {
    // Contract chỉ có danh sách phẳng (không lọc theo notificationId);
    // lọc ở client để giữ nguyên cách xem theo từng thông báo của trang admin.
    const res = await apiClient.get<PaginatedResponse<NotificationDeliveryLog>>(
      `/api/v1/admin/notification-delivery-logs${toQuery({ page: '1', pageSize: '100' })}`,
    );
    const items = (res.items ?? []).filter((d) => d.notificationId === notificationId);
    return { ...res, items, total: items.length };
  },

  listNotificationAuditLogs(params?: {
    channelType?: string;
    templateCode?: string;
    from?: string;
    to?: string;
  }): Promise<PaginatedResponse<NotificationAuditLog>> {
    return apiClient.get<PaginatedResponse<NotificationAuditLog>>(
      `/api/v1/admin/notification-audit-logs${toQuery({
        channelType: params?.channelType,
        templateCode: params?.templateCode,
        from: params?.from,
        to: params?.to,
      })}`,
    );
  },
};
