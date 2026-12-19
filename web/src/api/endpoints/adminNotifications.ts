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

type RawRecord = Record<string, unknown>;

/**
 * Reminder admin lists use mixed envelopes:
 * real service `{ data: [...] }` or `{ data: { items, page, pageSize, total } }`,
 * MSW fixtures flat `{ items, page, pageSize, total }`. Normalize all to PaginatedResponse.
 */
function normalizeList<T>(res: unknown, mapItem: (raw: RawRecord) => T): PaginatedResponse<T> {
  const envelope = (res ?? {}) as RawRecord;
  const rawData = envelope.data;
  const rawItems: unknown[] = Array.isArray(rawData)
    ? rawData
    : Array.isArray((rawData as { items?: unknown })?.items)
      ? ((rawData as { items: unknown[] }).items)
      : Array.isArray(envelope.items)
        ? (envelope.items as unknown[])
        : [];
  const pageObj = (!Array.isArray(rawData) && rawData && typeof rawData === 'object'
    ? (rawData as RawRecord)
    : {}) as { page?: number; pageSize?: number; total?: number };
  const meta = (envelope.meta ?? {}) as { page?: number; size?: number; totalElements?: number };
  const flat = envelope as unknown as PaginatedResponse<unknown>;
  return {
    items: rawItems.map((item) => mapItem(item as RawRecord)),
    page: meta.page ?? pageObj.page ?? flat.page ?? 0,
    pageSize: meta.size ?? pageObj.pageSize ?? flat.pageSize ?? rawItems.length,
    total: meta.totalElements ?? pageObj.total ?? flat.total ?? rawItems.length,
  };
}

function asChannelType(value: unknown): NotificationChannelType {
  return value === 'SMS' || value === 'IN_APP' || value === 'EMAIL'
    ? (value as NotificationChannelType)
    : 'EMAIL';
}

function mapChannel(raw: RawRecord): NotificationChannelConfig {
  const enabled =
    typeof raw.enabled === 'boolean'
      ? raw.enabled
      : typeof raw.isActive === 'boolean'
        ? raw.isActive
        : raw.status !== 'INACTIVE';
  const channelCode = String(raw.channelCode ?? raw.channelType ?? '');
  return {
    notificationChannelId: String(raw.notificationChannelId ?? raw.id ?? ''),
    channelType: asChannelType(raw.channelType ?? channelCode),
    name: String(raw.name ?? raw.displayName ?? channelCode),
    providerLabel: String(raw.providerLabel ?? raw.providerName ?? ''),
    enabled,
    status: enabled ? 'ACTIVE' : 'INACTIVE',
  };
}

function extractVariables(body: string): string[] {
  return [...new Set(body.match(/\{\{\s*[\w.]+\s*\}\}/g) ?? [])];
}

function mapTemplate(
  raw: RawRecord,
  channelTypeById?: Map<string, NotificationChannelType>,
): NotificationTemplateConfig {
  const body = String(raw.bodyTemplate ?? '');
  const code = String(raw.code ?? raw.templateCode ?? '');
  const channelId =
    typeof raw.notificationChannelId === 'string' ? raw.notificationChannelId : undefined;
  const enabled =
    typeof raw.isActive === 'boolean'
      ? raw.isActive
      : raw.status !== 'INACTIVE';
  return {
    notificationTemplateId: String(raw.notificationTemplateId ?? raw.id ?? ''),
    notificationChannelId: channelId,
    locale: typeof raw.locale === 'string' ? raw.locale : undefined,
    version: typeof raw.version === 'number' ? raw.version : undefined,
    code,
    name: String(raw.name ?? code),
    channelType:
      raw.channelType !== undefined
        ? asChannelType(raw.channelType)
        : channelId
          ? (channelTypeById?.get(channelId) ?? 'EMAIL')
          : 'EMAIL',
    bodyTemplate: body,
    variables: Array.isArray(raw.variables)
      ? (raw.variables as unknown[]).filter((v): v is string => typeof v === 'string')
      : extractVariables(body),
    status: enabled ? 'ACTIVE' : 'INACTIVE',
  };
}

function mapJob(raw: RawRecord): ReminderJob {
  return {
    reminderJobId: String(raw.reminderJobId ?? raw.id ?? ''),
    jobCode: String(raw.jobCode ?? raw.reminderJobId ?? raw.id ?? ''),
    jobType: String(raw.jobType ?? ''),
    notificationId: String(raw.notificationId ?? ''),
    scheduledAt: String(raw.scheduledAt ?? ''),
    status: (raw.status as ReminderJob['status']) ?? 'SCHEDULED',
    channelType: asChannelType(raw.channelType),
    targetLabel: String(raw.targetLabel ?? raw.recipientLabel ?? ''),
  };
}

function mapAttempt(raw: RawRecord): ReminderAttempt {
  return {
    attemptId: String(raw.attemptId ?? raw.id ?? ''),
    reminderJobId: String(raw.reminderJobId ?? ''),
    attemptNumber: typeof raw.attemptNumber === 'number' ? raw.attemptNumber : 0,
    status: (raw.status as ReminderAttempt['status']) ?? 'FAILED',
    attemptedAt: String(raw.attemptedAt ?? raw.createdAt ?? ''),
    errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : undefined,
  };
}

function mapDeliveryLog(raw: RawRecord): NotificationDeliveryLog {
  return {
    deliveryLogId: String(raw.deliveryLogId ?? raw.id ?? ''),
    notificationId: String(raw.notificationId ?? ''),
    channelType: asChannelType(raw.channelType),
    attemptCount: typeof raw.attemptCount === 'number' ? raw.attemptCount : 0,
    status: (raw.status as NotificationDeliveryLog['status']) ?? 'FAILED',
    errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : undefined,
    lastAttemptAt: String(raw.lastAttemptAt ?? raw.updatedAt ?? ''),
  };
}

function mapAuditLog(raw: RawRecord): NotificationAuditLog {
  const action = String(raw.action ?? raw.actionCode ?? '');
  const outcome = typeof raw.outcome === 'string' ? raw.outcome : '';
  return {
    id: String(raw.id ?? raw.auditId ?? ''),
    occurredAt: String(raw.occurredAt ?? raw.createdAt ?? ''),
    actorUserId: String(raw.actorUserId ?? ''),
    actorEmail:
      typeof raw.actorEmail === 'string' && raw.actorEmail
        ? raw.actorEmail
        : String(raw.actorUserId ?? ''),
    action,
    channelType: typeof raw.channelType === 'string' ? raw.channelType : undefined,
    templateCode:
      typeof raw.templateCode === 'string' ? raw.templateCode : undefined,
    detail:
      typeof raw.detail === 'string' && raw.detail
        ? raw.detail
        : [action, outcome].filter(Boolean).join(' · '),
  };
}

async function channelTypeById(): Promise<Map<string, NotificationChannelType>> {
  try {
    const res = await apiClient.get<unknown>('/api/v1/admin/notification-channels');
    const page = normalizeList(res, mapChannel);
    return new Map(page.items.map((c) => [c.notificationChannelId, c.channelType]));
  } catch {
    return new Map();
  }
}

export interface CreateNotificationTemplateVersionInput {
  notificationChannelId: string;
  templateCode: string;
  locale: string;
  subjectTemplate?: string | null;
  bodyTemplate: string;
}

export const adminNotificationsApi = {
  async listNotificationChannels(): Promise<PaginatedResponse<NotificationChannelConfig>> {
    const res = await apiClient.get<unknown>('/api/v1/admin/notification-channels');
    return normalizeList(res, mapChannel);
  },

  async createNotificationChannel(
    body: {
      channelType: NotificationChannelType;
      name: string;
      providerLabel: string;
      enabled?: boolean;
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<NotificationChannelConfig>> {
    const res = await apiClient.post<DataEnvelope<RawRecord>>(
      '/api/v1/admin/notification-channels',
      {
        channelCode: body.channelType,
        displayName: body.name,
        providerName: body.providerLabel || null,
        isActive: body.enabled ?? true,
      },
      { idempotencyKey },
    );
    return { data: mapChannel(res.data ?? {}), requestId: res.requestId };
  },

  async updateNotificationChannel(
    notificationChannelId: string,
    body: Partial<{ name: string; providerLabel: string; enabled: boolean }>,
  ): Promise<DataEnvelope<NotificationChannelConfig>> {
    const res = await apiClient.patch<DataEnvelope<RawRecord>>(
      `/api/v1/admin/notification-channels/${encodeURIComponent(notificationChannelId)}`,
      {
        ...(body.name !== undefined ? { displayName: body.name } : {}),
        ...(body.providerLabel !== undefined ? { providerName: body.providerLabel } : {}),
        ...(body.enabled !== undefined ? { isActive: body.enabled } : {}),
      },
    );
    return { data: mapChannel(res.data ?? {}), requestId: res.requestId };
  },

  async setNotificationChannelEnabled(
    notificationChannelId: string,
    enabled: boolean,
  ): Promise<DataEnvelope<NotificationChannelConfig>> {
    const res = await apiClient.patch<DataEnvelope<RawRecord>>(
      `/api/v1/admin/notification-channels/${encodeURIComponent(notificationChannelId)}`,
      { isActive: enabled },
    );
    return { data: mapChannel(res.data ?? {}), requestId: res.requestId };
  },

  async listNotificationTemplates(): Promise<PaginatedResponse<NotificationTemplateConfig>> {
    const [res, typeById] = await Promise.all([
      apiClient.get<unknown>('/api/v1/admin/notification-templates'),
      channelTypeById(),
    ]);
    return normalizeList(res, (raw) => mapTemplate(raw, typeById));
  },

  /** Template content is immutable per version: saving edits creates a new version (contract POST). */
  async createNotificationTemplate(
    body: CreateNotificationTemplateVersionInput,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<NotificationTemplateConfig>> {
    const [res, typeById] = await Promise.all([
      apiClient.post<DataEnvelope<RawRecord>>(
        '/api/v1/admin/notification-templates',
        {
          notificationChannelId: body.notificationChannelId,
          templateCode: body.templateCode,
          locale: body.locale,
          subjectTemplate: body.subjectTemplate ?? null,
          bodyTemplate: body.bodyTemplate,
        },
        { idempotencyKey },
      ),
      channelTypeById(),
    ]);
    return { data: mapTemplate(res.data ?? {}, typeById), requestId: res.requestId };
  },

  /** Contract PATCH only toggles isActive; content changes go through createNotificationTemplate. */
  async updateNotificationTemplate(
    notificationTemplateId: string,
    body: { isActive: boolean },
  ): Promise<DataEnvelope<NotificationTemplateConfig>> {
    const [res, typeById] = await Promise.all([
      apiClient.patch<DataEnvelope<RawRecord>>(
        `/api/v1/admin/notification-templates/${encodeURIComponent(notificationTemplateId)}`,
        { isActive: body.isActive },
      ),
      channelTypeById(),
    ]);
    return { data: mapTemplate(res.data ?? {}, typeById), requestId: res.requestId };
  },

  async changeNotificationTemplateStatus(
    notificationTemplateId: string,
    status: 'ACTIVE' | 'INACTIVE',
  ): Promise<DataEnvelope<NotificationTemplateConfig>> {
    return adminNotificationsApi.updateNotificationTemplate(notificationTemplateId, {
      isActive: status === 'ACTIVE',
    });
  },

  async listReminderJobs(): Promise<PaginatedResponse<ReminderJob>> {
    const res = await apiClient.get<unknown>('/api/v1/admin/reminder/jobs');
    return normalizeList(res, mapJob);
  },

  async listReminderAttempts(
    reminderJobId: string,
  ): Promise<PaginatedResponse<ReminderAttempt>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/admin/reminder/jobs/${encodeURIComponent(reminderJobId)}/attempts`,
    );
    return normalizeList(res, mapAttempt);
  },

  async listNotificationDeliveryLogs(
    notificationId: string,
  ): Promise<PaginatedResponse<NotificationDeliveryLog>> {
    // Contract chỉ có danh sách phẳng (không lọc theo notificationId);
    // lọc ở client để giữ nguyên cách xem theo từng thông báo của trang admin.
    const res = await apiClient.get<unknown>(
      `/api/v1/admin/notification-delivery-logs${toQuery({ page: '1', pageSize: '100' })}`,
    );
    const page = normalizeList(res, mapDeliveryLog);
    const items = page.items.filter((d) => d.notificationId === notificationId);
    return { ...page, items, total: items.length };
  },

  async listNotificationAuditLogs(params?: {
    channelType?: string;
    templateCode?: string;
    from?: string;
    to?: string;
  }): Promise<PaginatedResponse<NotificationAuditLog>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/admin/notification-audit-logs${toQuery({
        channelType: params?.channelType,
        templateCode: params?.templateCode,
        from: params?.from,
        to: params?.to,
      })}`,
    );
    return normalizeList(res, mapAuditLog);
  },
};
