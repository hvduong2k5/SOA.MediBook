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
  if (params.pageSize !== undefined) search.set('pageSize', String(params.pageSize));
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export const adminAuditApi = {
  listIdentityAuditLogs(
    params?: AuditFilterParams,
  ): Promise<DataEnvelope<PaginatedResponse<IdentityAuditLog>>> {
    return apiClient.get<DataEnvelope<PaginatedResponse<IdentityAuditLog>>>(
      `/api/v1/admin/identity-audit-logs${toQuery(params)}`,
    );
  },

  listProviderAuditLogs(
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<ServiceAuditLogEntry>> {
    return apiClient.get<PaginatedResponse<ServiceAuditLogEntry>>(
      `/api/v1/provider/audit-logs${toQuery(params)}`,
    );
  },

  listPatientProfileAudit(
    patientId: string,
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<ServiceAuditLogEntry>> {
    return apiClient.get<PaginatedResponse<ServiceAuditLogEntry>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/audit-logs${toQuery(params)}`,
    );
  },

  listSchedulingAuditLogs(
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<ServiceAuditLogEntry>> {
    return apiClient.get<PaginatedResponse<ServiceAuditLogEntry>>(
      `/api/v1/admin/scheduling-audit-logs${toQuery(params)}`,
    );
  },

  listClinicalAuditLogs(encounterId: string): Promise<ClinicalAuditLog[]> {
    return apiClient.get<ClinicalAuditLog[]>(
      `/api/v1/clinical/encounters/${encodeURIComponent(encounterId)}/audit-logs`,
    );
  },

  listNotificationAuditLogs(
    params?: AuditFilterParams,
  ): Promise<PaginatedResponse<NotificationAuditLog>> {
    return apiClient.get<PaginatedResponse<NotificationAuditLog>>(
      `/api/v1/admin/notification-audit-logs${toQuery(params)}`,
    );
  },
};
