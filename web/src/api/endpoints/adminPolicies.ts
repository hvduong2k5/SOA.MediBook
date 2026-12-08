import { apiClient } from '@/api/client';
import type {
  BookingPolicy,
  QueuePolicy,
  UpdateBookingPolicyRequest,
  UpdateQueuePolicyRequest,
} from '@/api/types';
import type { DataEnvelope } from '@/types/common';

export const adminPoliciesApi = {
  getBookingPolicy(): Promise<DataEnvelope<BookingPolicy>> {
    return apiClient.get<DataEnvelope<BookingPolicy>>('/api/v1/admin/booking-policy');
  },

  updateBookingPolicy(body: UpdateBookingPolicyRequest): Promise<DataEnvelope<BookingPolicy>> {
    return apiClient.put<DataEnvelope<BookingPolicy>>('/api/v1/admin/booking-policy', body);
  },

  getQueuePolicy(): Promise<DataEnvelope<QueuePolicy>> {
    return apiClient.get<DataEnvelope<QueuePolicy>>('/api/v1/admin/queue-policy');
  },

  updateQueuePolicy(body: UpdateQueuePolicyRequest): Promise<DataEnvelope<QueuePolicy>> {
    return apiClient.put<DataEnvelope<QueuePolicy>>('/api/v1/admin/queue-policy', body);
  },
};
