import { apiClient } from '@/api/client';
import type {
  ClinicalAuditLog,
  IdentityAuditLog,
  NotificationAuditLog,
  ServiceAuditLogEntry,
} from '@/api/types';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';

export interface AuditFilterParams {
  actor?: string;
  action?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

function toQuery(params?: AuditFilterParams): string {
  if (!params) return '';
  const search = new URLSearchParams();
  if (params.actor) search.set('actor', params.actor);
  if (params.action) search.set('action', params.action);
  if (params.from) search.set('from', params.from);
  if (params.to) search.set('to', params.to);
  if (params.page !== undefined) search.set('page', String(params.page));
  // Contract pagination uses `size` (pageSize is rejected with 422 by Scheduling).
  if (params.pageSize !== undefined) search.set('size', String(params.pageSize));
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

type RawRecord = Record<string, unknown>;

/**
 * Audit list endpoints use mixed envelopes:
 * real `{ data: [...], meta }` (Identity/Scheduling/Provider/Patient) or
 * `{ data: { items, page, pageSize, total } }` (Reminder), MSW flat `{ items, ... }`.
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
    page: (meta.page ?? pageObj.page ?? flat.page ?? 0) + (meta.page !== undefined ? 1 : 0),
    pageSize: meta.size ?? pageObj.pageSize ?? flat.pageSize ?? rawItems.length,
    total: meta.totalElements ?? pageObj.total ?? flat.total ?? rawItems.length,
  };
}

function formatDetailValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') {
    const text = JSON.stringify(value);
    return text.length > 40 ? `${text.slice(0, 40)}…` : text;
  }
  return String(value);
}

/**
 * Audit detail can be a free-text string (most services) or a structured object
 * (Scheduling policy before/after diffs). Render objects as a readable diff
 * summary instead of raw JSON that overflows the table.
 */
function detailToString(detail: unknown, fallback: string): string {
  if (typeof detail === 'string' && detail) return detail;
  if (detail && typeof detail === 'object') {
    const record = detail as Record<string, unknown>;
    const before = record.before as Record<string, unknown> | undefined;
    const after = record.after as Record<string, unknown> | undefined;
    if (before && after && typeof before === 'object' && typeof after === 'object') {
      const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
      const diffs = keys
        .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
        .map((k) => `${k}: ${formatDetailValue(before[k])} → ${formatDetailValue(after[k])}`);
      return diffs.length > 0 ? diffs.join(' · ') : fallback;
    }
    const entries = Object.entries(record)
      .slice(0, 6)
      .map(([key, value]) => `${key}: ${formatDetailValue(value)}`);
    return entries.length > 0 ? entries.join(' · ') : fallback;
  }
  return fallback;
}

function mapIdentityAudit(raw: RawRecord): IdentityAuditLog {
  const action = String(raw.action ?? raw.actionCode ?? '');
  const outcome = typeof raw.outcome === 'string' ? raw.outcome : '';
  return {
    id: String(raw.id ?? raw.auditId ?? ''),
    occurredAt: String(raw.occurredAt ?? ''),
    actorUserId: String(raw.actorUserId ?? ''),
    actorEmail:
      typeof raw.actorEmail === 'string' && raw.actorEmail
        ? raw.actorEmail
        : String(raw.actorUserId ?? ''),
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

function mapServiceAudit(raw: RawRecord, fallbackService: string): ServiceAuditLogEntry {
  const actorLabel =
    typeof raw.actorLabel === 'string' && raw.actorLabel
      ? raw.actorLabel
      : typeof raw.actorUserId === 'string' && raw.actorUserId
        ? `${raw.actorUserId.slice(0, 8)}…`
        : typeof raw.actorEmail === 'string'
          ? raw.actorEmail
          : 'system';
  const action = String(raw.action ?? raw.actionCode ?? '');
  return {
    id: String(raw.id ?? raw.auditId ?? raw.auditLogId ?? ''),
    service: typeof raw.service === 'string' ? raw.service : fallbackService,
    actorUserId: typeof raw.actorUserId === 'string' ? raw.actorUserId : '',
    actorLabel,
    action,
    branchId: typeof raw.branchId === 'string' ? raw.branchId : null,
    resourceId:
      typeof raw.resourceId === 'string'
        ? raw.resourceId
        : typeof raw.resourceType === 'string'
          ? raw.resourceType
          : '',
    result: String(raw.result ?? raw.outcome ?? 'SUCCESS'),
    detail: detailToString(raw.detail, action),
    occurredAt: String(raw.occurredAt ?? raw.createdAt ?? ''),
  };
}

function mapNotificationAudit(raw: RawRecord): NotificationAuditLog {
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
    templateCode: typeof raw.templateCode === 'string' ? raw.templateCode : undefined,
    detail: detailToString(raw.detail, [action, outcome].filter(Boolean).join(' · ')),
  };
}

export const adminAuditApi = {
  async listIdentityAuditLogs(
    params?: AuditFilterParams,
  ): Promise<DataEnvelope<PaginatedResponse<IdentityAuditLog>>> {
    const res = await apiClient.get<unknown>(`/api/v1/admin/identity-audit-logs${toQuery(params)}`);
    const envelope = (res ?? {}) as RawRecord;
    return {
      data: normalizeList(res, mapIdentityAudit),
      requestId: typeof envelope.requestId === 'string' ? envelope.requestId : undefined,
    };
  },

  async listProviderAuditLogs(
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<ServiceAuditLogEntry>> {
    const res = await apiClient.get<unknown>(`/api/v1/provider/audit-logs${toQuery(params)}`);
    return normalizeList(res, (raw) => mapServiceAudit(raw, 'PROVIDER'));
  },

  async listPatientProfileAudit(
    patientId: string,
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<ServiceAuditLogEntry>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/audit-logs${toQuery(params)}`,
    );
    return normalizeList(res, (raw) => {
      const mapped = mapServiceAudit(raw, 'PATIENT');
      return {
        ...mapped,
        resourceId: mapped.resourceId || patientId,
        detail:
          typeof raw.detail === 'string' && raw.detail
            ? raw.detail
            : typeof raw.actionCode === 'string'
              ? raw.actionCode
              : mapped.detail,
      };
    });
  },

  async listSchedulingAuditLogs(
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<ServiceAuditLogEntry>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/admin/scheduling-audit-logs${toQuery(params)}`,
    );
    return normalizeList(res, (raw) => mapServiceAudit(raw, 'SCHEDULING'));
  },

  listClinicalAuditLogs(encounterId: string): Promise<ClinicalAuditLog[]> {
    return apiClient.get<ClinicalAuditLog[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/audit-logs`,
    );
  },

  async listNotificationAuditLogs(
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<NotificationAuditLog>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/admin/notification-audit-logs${toQuery(params)}`,
    );
    return normalizeList(res, mapNotificationAudit);
  },
};
