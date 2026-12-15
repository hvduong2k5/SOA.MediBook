import { apiClient } from '@/api/client';
import { normalizePage } from '@/api/pagination';
import type {
  AppointmentDailyStatistic,
  CompletedEncountersByDoctorItem,
  NoShowStatistic,
  PatientCountStatistic,
  QueueDailyStatistic,
  QueueWaitTimeStatistic,
} from '@/api/types';
import type { DataEnvelope, PaginatedData, PaginatedResponse } from '@/types/common';

function toQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export interface DailyStatisticsParams {
  fromDate: string;
  toDate: string;
  branchId?: string;
  page?: number;
  size?: number;
  sort?: string;
}

export const statisticsApi = {
  getPatientCountStatistics(params?: {
    from?: string;
    to?: string;
  }): Promise<DataEnvelope<PatientCountStatistic[]>> {
    return apiClient.get<DataEnvelope<PatientCountStatistic[]>>(
      `/api/v1/statistics/patients${toQuery({ from: params?.from, to: params?.to })}`,
    );
  },

  async getAppointmentDailyStatistics(
    params: DailyStatisticsParams,
  ): Promise<PaginatedResponse<AppointmentDailyStatistic>> {
    const res = await apiClient.get<PaginatedData<AppointmentDailyStatistic>>(
      `/api/v1/statistics/appointments/daily${toQuery({ ...params })}`,
    );
    return normalizePage(res);
  },

  async getQueueDailyStatistics(
    params: DailyStatisticsParams,
  ): Promise<PaginatedResponse<QueueDailyStatistic>> {
    const res = await apiClient.get<PaginatedData<QueueDailyStatistic>>(
      `/api/v1/statistics/queues/daily${toQuery({ ...params })}`,
    );
    return normalizePage(res);
  },

  async getNoShowStatistics(
    params: DailyStatisticsParams & { doctorId?: string },
  ): Promise<PaginatedResponse<NoShowStatistic>> {
    const res = await apiClient.get<PaginatedData<NoShowStatistic>>(
      `/api/v1/statistics/queues/no-shows${toQuery({ ...params })}`,
    );
    return normalizePage(res);
  },

  getQueueWaitTimeStatistics(params: {
    fromDate: string;
    toDate: string;
    branchId?: string;
  }): Promise<DataEnvelope<QueueWaitTimeStatistic>> {
    return apiClient.get<DataEnvelope<QueueWaitTimeStatistic>>(
      `/api/v1/statistics/queues/wait-times${toQuery({ ...params })}`,
    );
  },

  async getCompletedEncountersByDoctor(params?: {
    from?: string;
    to?: string;
    doctorId?: string;
    specialtyId?: string;
  }): Promise<DataEnvelope<{ items: CompletedEncountersByDoctorItem[]; total: number }>> {
    const res = await apiClient.get<
      DataEnvelope<CompletedEncountersByDoctorItem[] | { items: CompletedEncountersByDoctorItem[]; total: number }>
    >(`/api/v1/statistics/clinical/completed-by-doctor${toQuery({ ...params })}`);
    const data = res.data;
    const items = Array.isArray(data) ? data : (data?.items ?? []);
    return {
      data: { items, total: Array.isArray(data) ? data.length : (data?.total ?? items.length) },
      requestId: res.requestId,
    };
  },
};
