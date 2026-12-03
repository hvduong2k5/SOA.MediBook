import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  CallNextQueueTicketRequest,
  CheckIn,
  CheckInRequest,
  CreateWalkInRequest,
  DispatchQueueTicketRequest,
  DoctorOperationalStatus,
  QueueAssignment,
  QueueTicket,
  QueueTicketEvent,
  ReasonRequest,
  ReprioritizeQueueTicketRequest,
  SetDoctorOperationalStatusRequest,
  TransferQueueTicketRequest,
  WalkInTicket,
} from '@/api/types';

export const queueApi = {
  listMyQueueTickets(params?: {
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<QueueTicket>> {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<QueueTicket>>(
      `/api/v1/queue-tickets/me${qs ? `?${qs}` : ''}`,
    );
  },

  listQueueTickets(params?: {
    branchId?: string;
    doctorId?: string;
    roomId?: string;
    status?: string;
    date?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<QueueTicket>> {
    const search = new URLSearchParams();
    if (params?.branchId) search.set('branchId', params.branchId);
    if (params?.doctorId) search.set('doctorId', params.doctorId);
    if (params?.roomId) search.set('roomId', params.roomId);
    if (params?.status) search.set('status', params.status);
    if (params?.date) search.set('date', params.date);
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<QueueTicket>>(
      `/api/v1/queue-tickets${qs ? `?${qs}` : ''}`,
    );
  },

  getQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.get<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}`,
    );
  },

  listCheckIns(params?: {
    branchId?: string;
    doctorId?: string;
    date?: string;
    page?: number;
    pageSize?: number;
    sort?: string;
  }): Promise<PaginatedResponse<CheckIn>> {
    const search = new URLSearchParams();
    if (params?.branchId) search.set('branchId', params.branchId);
    if (params?.doctorId) search.set('doctorId', params.doctorId);
    if (params?.date) search.set('date', params.date);
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    if (params?.sort) search.set('sort', params.sort);
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<CheckIn>>(
      `/api/v1/check-ins${qs ? `?${qs}` : ''}`,
    );
  },

  checkInPatient(
    payload: CheckInRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<CheckIn>> {
    return apiClient.post<DataEnvelope<CheckIn>>('/api/v1/check-ins', payload, {
      idempotencyKey,
    });
  },

  markQueueTicketLate(
    queueTicketId: string,
    payload: ReasonRequest = {},
  ): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/mark-late`,
      payload,
    );
  },

  markQueueTicketNoShow(
    queueTicketId: string,
    payload: ReasonRequest = {},
  ): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/mark-no-show`,
      payload,
    );
  },

  createWalkInTicket(
    payload: CreateWalkInRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<WalkInTicket>> {
    return apiClient.post<DataEnvelope<WalkInTicket>>('/api/v1/walk-ins', payload, {
      idempotencyKey,
    });
  },

  dispatchQueueTicket(
    queueTicketId: string,
    payload: DispatchQueueTicketRequest,
  ): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/dispatch`,
      payload,
    );
  },

  transferQueueTicket(
    queueTicketId: string,
    payload: TransferQueueTicketRequest,
  ): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/transfer`,
      payload,
    );
  },

  reprioritizeQueueTicket(
    queueTicketId: string,
    payload: ReprioritizeQueueTicketRequest,
  ): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/reprioritize`,
      payload,
    );
  },

  getDoctorOperationalStatus(doctorId: string): Promise<DataEnvelope<DoctorOperationalStatus>> {
    return apiClient.get<DataEnvelope<DoctorOperationalStatus>>(
      `/api/v1/doctors/${encodeURIComponent(doctorId)}/operational-status`,
    );
  },

  callNextQueueTicket(payload: CallNextQueueTicketRequest = {}): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      '/api/v1/queue-tickets/call-next',
      payload,
    );
  },

  callQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/call`,
      {},
    );
  },

  startQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/start`,
      {},
    );
  },

  completeQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.post<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/complete`,
      {},
    );
  },

  listQueueEvents(queueTicketId: string): Promise<DataEnvelope<QueueTicketEvent[]>> {
    return apiClient.get<DataEnvelope<QueueTicketEvent[]>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/events`,
    );
  },

  listQueueAssignments(queueTicketId: string): Promise<DataEnvelope<QueueAssignment[]>> {
    return apiClient.get<DataEnvelope<QueueAssignment[]>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}/assignments`,
    );
  },

  setDoctorOperationalStatus(
    doctorId: string,
    payload: SetDoctorOperationalStatusRequest,
  ): Promise<DataEnvelope<DoctorOperationalStatus>> {
    return apiClient.put<DataEnvelope<DoctorOperationalStatus>>(
      `/api/v1/doctors/${encodeURIComponent(doctorId)}/operational-status`,
      payload,
    );
  },
};
