import { apiClient } from '@/api/client';
import { normalizePage } from '@/api/pagination';
import { scheduleVersionHeaders } from '@/api/providerVersion';
import type { DataEnvelope, PaginatedData, PaginatedResponse } from '@/types/common';
import type {
  CreateDoctorLeaveRequest,
  CreateDoctorScheduleRequest,
  DoctorLeave,
  DoctorLeaveStatus,
  DoctorSchedule,
  DoctorScheduleStatus,
  Holiday,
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

type RawRecord = Record<string, unknown>;

/** Provider lists return `{ data: [...], meta }` (real) or flat `{ items }` (MSW). */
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

function mapWorkShift(raw: RawRecord): WorkShift {
  return {
    shiftId: String(raw.shiftId ?? raw.id ?? ''),
    branchId: String(raw.branchId ?? ''),
    shiftCode: String(raw.shiftCode ?? ''),
    shiftName: String(raw.shiftName ?? ''),
    startsAtTime: String(raw.startsAtTime ?? ''),
    endsAtTime: String(raw.endsAtTime ?? ''),
    slotDurationMinutes:
      typeof raw.slotDurationMinutes === 'number' ? raw.slotDurationMinutes : undefined,
    status: raw.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
  };
}

function mapHoliday(raw: RawRecord): Holiday {
  return {
    holidayId: String(raw.holidayId ?? raw.id ?? ''),
    branchId: typeof raw.branchId === 'string' ? raw.branchId : null,
    holidayDate: String(raw.holidayDate ?? ''),
    name: String(raw.name ?? raw.holidayName ?? ''),
    description: typeof raw.description === 'string' ? raw.description : undefined,
    status: raw.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
  };
}

function mapLeave(raw: RawRecord): DoctorLeave {
  return {
    leaveId: String(raw.leaveId ?? raw.id ?? ''),
    doctorId: String(raw.doctorId ?? ''),
    startsAt: String(raw.startsAt ?? ''),
    endsAt: String(raw.endsAt ?? ''),
    reason: typeof raw.reason === 'string' ? raw.reason : undefined,
    status: (raw.status as DoctorLeaveStatus) ?? 'PENDING',
    requestedByUserId: typeof raw.requestedByUserId === 'string' ? raw.requestedByUserId : undefined,
    reviewedByUserId: typeof raw.reviewedByUserId === 'string' ? raw.reviewedByUserId : undefined,
    reviewedAt: typeof raw.reviewedAt === 'string' ? raw.reviewedAt : undefined,
  };
}

export const providerApi = {
  async listSchedules(params?: {
    doctorId?: string;
    branchId?: string;
    from?: string;
    to?: string;
    status?: DoctorScheduleStatus;
    page?: number;
    size?: number;
  }): Promise<PaginatedResponse<DoctorSchedule>> {
    const res = await apiClient.get<PaginatedData<DoctorSchedule> | PaginatedResponse<DoctorSchedule>>(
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
    return 'data' in res ? normalizePage(res) : res;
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
    expectedVersion: number | undefined,
  ): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.patch<DataEnvelope<DoctorSchedule>>(
      `/api/v2/provider/doctor-schedules/${encodeURIComponent(scheduleId)}`,
      body,
      { headers: scheduleVersionHeaders(expectedVersion) },
    );
  },

  publishSchedule(scheduleId: string, expectedVersion: number | undefined): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.post<DataEnvelope<DoctorSchedule>>(
      `/api/v2/provider/doctor-schedules/${encodeURIComponent(scheduleId)}/publish`,
      undefined,
      { headers: scheduleVersionHeaders(expectedVersion) },
    );
  },

  cancelSchedule(scheduleId: string, reason: string, expectedVersion: number | undefined): Promise<DataEnvelope<DoctorSchedule>> {
    return apiClient.post<DataEnvelope<DoctorSchedule>>(
      `/api/v2/provider/doctor-schedules/${encodeURIComponent(scheduleId)}/cancel`,
      { reason },
      { headers: scheduleVersionHeaders(expectedVersion) },
    );
  },

  async listLeaves(params?: {
    doctorId?: string;
    status?: DoctorLeaveStatus;
    from?: string;
    to?: string;
    page?: number;
    size?: number;
  }): Promise<PaginatedResponse<DoctorLeave>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/provider/doctor-leaves${toQuery({
        doctorId: params?.doctorId,
        status: params?.status,
        from: params?.from,
        to: params?.to,
        page: params?.page,
        size: params?.size ?? 100,
      })}`,
    );
    return normalizeList(res, mapLeave);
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

  async listWorkShifts(params?: {
    branchId?: string;
    status?: 'ACTIVE' | 'INACTIVE';
    page?: number;
    size?: number;
  }): Promise<PaginatedResponse<WorkShift>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/provider/work-shifts${toQuery({
        branchId: params?.branchId,
        status: params?.status,
        page: params?.page,
        size: params?.size ?? 100,
      })}`,
    );
    return normalizeList(res, mapWorkShift);
  },

  createWorkShift(
    body: {
      branchId: string;
      shiftCode: string;
      shiftName: string;
      startsAtTime: string;
      endsAtTime: string;
      slotDurationMinutes?: number;
    },
    idempotencyKey?: string,
  ): Promise<DataEnvelope<WorkShift>> {
    // Contract CreateWorkShiftsRequest has no slotDurationMinutes (additionalProperties: false).
    const wire = {
      branchId: body.branchId,
      shiftCode: body.shiftCode,
      shiftName: body.shiftName,
      startsAtTime: body.startsAtTime,
      endsAtTime: body.endsAtTime,
    };
    return apiClient.post<DataEnvelope<WorkShift>>('/api/v1/provider/work-shifts', wire, {
      idempotencyKey,
    });
  },

  updateWorkShift(
    workShiftId: string,
    body: Partial<{
      shiftName: string;
      startsAtTime: string;
      endsAtTime: string;
      slotDurationMinutes: number;
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<WorkShift>> {
    const wire: {
      shiftName?: string;
      startsAtTime?: string;
      endsAtTime?: string;
      status?: 'ACTIVE' | 'INACTIVE';
    } = {};
    if (body.shiftName !== undefined) wire.shiftName = body.shiftName;
    if (body.startsAtTime !== undefined) wire.startsAtTime = body.startsAtTime;
    if (body.endsAtTime !== undefined) wire.endsAtTime = body.endsAtTime;
    if (body.status !== undefined) wire.status = body.status;
    return apiClient.patch<DataEnvelope<WorkShift>>(
      `/api/v1/provider/work-shifts/${encodeURIComponent(workShiftId)}`,
      wire,
    );
  },

  async listHolidays(params?: { branchId?: string }): Promise<PaginatedResponse<Holiday>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/provider/holidays${toQuery({
        branchId: params?.branchId,
        size: 100,
      })}`,
    );
    return normalizeList(res, mapHoliday);
  },

  createHoliday(
    body: {
      branchId?: string | null;
      holidayDate: string;
      name: string;
      description?: string;
    },
    idempotencyKey?: string,
  ): Promise<DataEnvelope<Holiday>> {
    return apiClient.post<DataEnvelope<Holiday>>('/api/v1/provider/holidays', {
      branchId: body.branchId ?? null,
      holidayDate: body.holidayDate,
      holidayName: body.name,
      description: body.description,
    }, {
      idempotencyKey,
    });
  },

  updateHoliday(
    holidayId: string,
    body: Partial<{
      holidayDate: string;
      name: string;
      description: string;
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<Holiday>> {
    const wire: Record<string, unknown> = {};
    if (body.holidayDate !== undefined) wire.holidayDate = body.holidayDate;
    if (body.name !== undefined) wire.holidayName = body.name;
    if (body.description !== undefined) wire.description = body.description;
    return apiClient.patch<DataEnvelope<Holiday>>(
      `/api/v1/provider/holidays/${encodeURIComponent(holidayId)}`,
      wire,
    );
  },

  deleteHoliday(holidayId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/provider/holidays/${encodeURIComponent(holidayId)}`,
    );
  },
};
