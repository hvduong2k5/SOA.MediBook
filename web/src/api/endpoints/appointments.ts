import { apiClient } from '@/api/client';
import type { PaginatedResponse } from '@/types/common';
import type { Appointment } from '@/api/types';

export const appointmentsApi = {
  listAppointments(params?: {
    page?: number;
    pageSize?: number;
    status?: string;
  }): Promise<PaginatedResponse<Appointment>> {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    if (params?.status) search.set('status', params.status);
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<Appointment>>(
      `/api/v1/appointments${qs ? `?${qs}` : ''}`,
    );
  },
};
