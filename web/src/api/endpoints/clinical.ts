import { apiClient } from '@/api/client';
import type { PaginatedResponse } from '@/types/common';
import type { PublishedEncounter } from '@/api/types';

export const clinicalApi = {
  listMyPublishedEncounters(params?: {
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<PublishedEncounter>> {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<PublishedEncounter>>(
      `/api/v1/clinical/encounters/me${qs ? `?${qs}` : ''}`,
    );
  },
};
