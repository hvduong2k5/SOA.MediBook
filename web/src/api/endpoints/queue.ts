import { apiClient } from '@/api/client';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
import type { QueueTicket } from '@/api/types';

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

  getQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>> {
    return apiClient.get<DataEnvelope<QueueTicket>>(
      `/api/v1/queue-tickets/${encodeURIComponent(queueTicketId)}`,
    );
  },
};
