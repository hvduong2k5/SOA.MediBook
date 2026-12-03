import { apiClient } from '@/api/client';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  CreateDoctorLeaveRequest,
  CreateDoctorScheduleRequest,
  DoctorLeave,
  DoctorLeaveStatus,
  DoctorSchedule,
  DoctorScheduleStatus,
  LeaveDecisionRequest,
  PatchDoctorLeaveRequest,
  PatchDoctorScheduleRequest,
  WorkShift,
} from '@/api/types';

function toQuery(params?: Record<string, string | number | undefined>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export const providerApi = {
  listSchedules(params?: {
    doctorId?: string;
    branchId?: string;
    from?: string;
    to?: string;
    status?: DoctorScheduleStatus;
    page?: number;
    size?: number;
  }): Promise<PaginatedResponse<DoctorSchedule>> {
    return apiClient.get<PaginatedResponse<DoctorSchedule>>(
      `/api/v1/provider/doctor-schedules${toQuery({
        doctorId: params?.doctorId,
        branchId: params?.branchId,
        from: params?.from,
        to: params?.to,
        status: params?.status,
        page: params?.page,
        size: params?.size ?? 100,
      })}`,
    );
  },

  getSchedule(scheduleId: string): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.get<DataEnvelope<DoctorSchedule>>(
      `/api/v1/provider/doctor-schedules/${encodeURIComponent(scheduleId)}`,
    );
  },

  createSchedule(
    body: CreateDoctorScheduleRequest,
    idempotencyKey: string,
  ): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.post<DataEnvelope<DoctorSchedule>>(
      '/api/v1/provider/doctor-schedules',
      body,
      { idempotencyKey },
    );
  },

  updateSchedule(
    scheduleId: string,
    body: PatchDoctorScheduleRequest,
  ): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.patch<DataEnvelope<DoctorSchedule>>(
      `/api/v1/provider/doctor-schedules/${encodeURIComponent(scheduleId)}`,
      body,
    );
  },

  publishSchedule(scheduleId: string): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.post<DataEnvelope<DoctorSchedule>>(
      `/api/v1/provider/doctor-schedules/${encodeURIComponent(scheduleId)}/publish`,
    );
  },

  cancelSchedule(scheduleId: string, reason: string): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.post<DataEnvelope<DoctorSchedule>>(
      `/api/v1/provider/doctor-schedules/${encodeURIComponent(scheduleId)}/cancel`,
      { reason },
    );
  },

  listLeaves(params?: {
    doctorId?: string;
    status?: DoctorLeaveStatus;
    from?: string;
    to?: string;
    page?: number;
    size?: number;
  }): Promise<PaginatedResponse<DoctorLeave>> {
    return apiClient.get<PaginatedResponse<DoctorLeave>>(
      `/api/v1/provider/doctor-leaves${toQuery({
        doctorId: params?.doctorId,
        status: params?.status,
        from: params?.from,
        to: params?.to,
        page: params?.page,
        size: params?.size ?? 100,
      })}`,
    );
  },

  createLeave(
    body: CreateDoctorLeaveRequest,
    idempotencyKey: string,
  ): Promise<DataEnvelope<DoctorLeave>> {
    return apiClient.post<DataEnvelope<DoctorLeave>>('/api/v1/provider/doctor-leaves', body, {
      idempotencyKey,
    });
  },

  updateLeave(leaveId: string, body: PatchDoctorLeaveRequest): Promise<DataEnvelope<DoctorLeave>> {
    return apiClient.patch<DataEnvelope<DoctorLeave>>(
      `/api/v1/provider/doctor-leaves/${encodeURIComponent(leaveId)}`,
      body,
    );
  },

  decideLeave(leaveId: string, body: LeaveDecisionRequest): Promise<DataEnvelope<DoctorLeave>> {
    return apiClient.post<DataEnvelope<DoctorLeave>>(
      `/api/v1/provider/doctor-leaves/${encodeURIComponent(leaveId)}/decision`,
      body,
    );
  },

  listWorkShifts(params?: {
    branchId?: string;
    status?: 'ACTIVE' | 'INACTIVE';
    page?: number;
    size?: number;
  }): Promise<PaginatedResponse<WorkShift>> {
    return apiClient.get<PaginatedResponse<WorkShift>>(
      `/api/v1/provider/work-shifts${toQuery({
        branchId: params?.branchId,
        status: params?.status,
        page: params?.page,
        size: params?.size ?? 100,
      })}`,
    );
  },
};
