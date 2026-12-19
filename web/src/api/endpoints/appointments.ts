import { ictDayRange } from '@/lib/booking';
import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import { formatClockIct, ictDateOf } from '@/lib/clinicTime';
import { applyPageParams, normalizePage } from '@/api/pagination';
import type { DataEnvelope, PaginatedData, PaginatedResponse } from '@/types/common';
import type {
  Appointment,
  AppointmentDto,
  AppointmentHistoryDto,
  AppointmentHistoryEntry,
  CancelAppointmentRequest,
  ConvertSlotReservationRequest,
  CreateAppointmentRequest,
  CreateSlotReservationRequest,
  RescheduleAppointmentRequest,
  ScheduleAffectedAppointment,
  SlotAvailabilityDto,
  SlotAvailabilityItem,
  SlotReservation,
} from '@/api/types';

/** Map the contract `Appointment` DTO into the UI view model. */
function toAppointmentView(dto: AppointmentDto): Appointment {
  return {
    id: dto.appointmentId,
    appointmentCode: dto.appointmentCode,
    patientId: dto.patientId,
    patientName: dto.patientName,
    doctorId: dto.doctorId,
    doctorName: dto.doctorName,
    specialtyId: dto.specialtyId,
    specialtyName: dto.specialtyName,
    branchId: dto.branchId,
    branchName: dto.branchName,
    roomId: dto.roomId,
    roomName: dto.roomName,
    slotId: dto.slotId,
    scheduledAt: dto.scheduledAt,
    scheduledDate: ictDateOf(dto.scheduledAt),
    startTime: formatClockIct(dto.scheduledAt),
    endTime: dto.endTime,
    source: dto.source,
    reason: dto.reason,
    status: dto.queueTicketId && (dto.status === 'PENDING' || dto.status === 'CONFIRMED')
      ? 'CHECKED_IN' : dto.status,
    queueTicketId: dto.queueTicketId,
  };
}

function toHistoryView(dto: AppointmentHistoryDto): AppointmentHistoryEntry {
  return {
    id: dto.historyId,
    appointmentId: dto.appointmentId,
    eventType: dto.actionCode,
    fromStatus: dto.fromStatus,
    toStatus: dto.toStatus,
    reason: dto.reason ?? undefined,
    occurredAt: dto.occurredAt,
  };
}

/**
 * Contract `getSlotAvailability` groups open slots by (date, branch, doctor, specialty).
 * The UI renders a flat grid, so flatten each group while deriving ICT clock times.
 */
function toSlotItems(res: PaginatedData<SlotAvailabilityDto>): PaginatedResponse<SlotAvailabilityItem> {
  const items: SlotAvailabilityItem[] = [];
  for (const group of res.data) {
    for (const slot of group.slots) {
      items.push({
        slotId: slot.slotId,
        doctorId: group.doctorId,
        specialtyId: group.specialtyId,
        branchId: group.branchId,
        roomId: slot.roomId,
        date: group.date,
        startTime: formatClockIct(slot.startsAt),
        endTime: formatClockIct(slot.endsAt),
        remaining: slot.remainingCapacity,
        status: 'AVAILABLE',
      });
    }
  }
  const page = normalizePage(res);
  return { ...page, items, total: items.length };
}

export const appointmentsApi = {
  async listAppointments(params?: {
    page?: number;
    pageSize?: number;
    status?: string;
    date?: string;
    patientId?: string;
    branchId?: string;
    from?: string;
    to?: string;
  }): Promise<PaginatedResponse<Appointment>> {
    const search = new URLSearchParams();
    applyPageParams(search, params);
    if (params?.status) search.set('status', params.status);
    if (params?.date) {
      const { from, to } = ictDayRange(params.date);
      search.set('from', from);
      search.set('to', to);
    }
    if (params?.patientId) search.set('patientId', params.patientId);
    if (params?.branchId) search.set('branchId', params.branchId);
    if (params?.from) search.set('from', params.from);
    if (params?.to) search.set('to', params.to);
    const qs = search.toString();
    const res = await apiClient.get<PaginatedData<AppointmentDto>>(
      `/api/v1/appointments${qs ? `?${qs}` : ''}`,
    );
    const page = normalizePage(res);
    return { ...page, items: page.items.map(toAppointmentView) };
  },

  async getAppointment(appointmentId: string): Promise<DataEnvelope<Appointment>> {
    const res = await apiClient.get<DataEnvelope<AppointmentDto>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}`,
    );
    return { ...res, data: toAppointmentView(res.data) };
  },

  async listAppointmentHistory(
    appointmentId: string,
  ): Promise<PaginatedResponse<AppointmentHistoryEntry>> {
    const res = await apiClient.get<PaginatedData<AppointmentHistoryDto>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/history`,
    );
    const page = normalizePage(res);
    return { ...page, items: page.items.map(toHistoryView) };
  },

  async rescheduleAppointment(
    appointmentId: string,
    payload: RescheduleAppointmentRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    const res = await apiClient.post<DataEnvelope<AppointmentDto>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/reschedule`,
      payload,
      { idempotencyKey },
    );
    return { ...res, data: toAppointmentView(res.data) };
  },

  async cancelAppointment(
    appointmentId: string,
    payload: CancelAppointmentRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    const res = await apiClient.post<DataEnvelope<AppointmentDto>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/cancel`,
      payload,
      { idempotencyKey },
    );
    return { ...res, data: toAppointmentView(res.data) };
  },

  async confirmAppointment(appointmentId: string): Promise<DataEnvelope<Appointment>> {
    const res = await apiClient.post<DataEnvelope<AppointmentDto>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/confirm`,
    );
    return { ...res, data: toAppointmentView(res.data) };
  },

  async getSlotAvailability(params: {
    doctorId?: string;
    fromDate: string;
    toDate: string;
    branchId?: string;
    specialtyId?: string;
  }): Promise<PaginatedResponse<SlotAvailabilityItem>> {
    const search = new URLSearchParams({
      fromDate: params.fromDate,
      toDate: params.toDate,
      size: '100',
    });
    if (params.doctorId) search.set('doctorId', params.doctorId);
    if (params.branchId) search.set('branchId', params.branchId);
    if (params.specialtyId) search.set('specialtyId', params.specialtyId);
    const requestPage = (page: number) => {
      search.set('page', String(page));
      return apiClient.get<PaginatedData<SlotAvailabilityDto>>(
        `/api/v1/slots/availability?${search.toString()}`,
        { skipAuth: true },
      );
    };
    const first = await requestPage(0);
    const groups = [...first.data];
    for (let page = 1; page < first.meta.totalPages; page++) {
      groups.push(...(await requestPage(page)).data);
    }
    const result = toSlotItems({ ...first, data: groups });
    return { ...result, page: 1, pageSize: result.items.length };
  },

  createSlotReservation(
    payload: CreateSlotReservationRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<SlotReservation>> {
    return apiClient.post<DataEnvelope<SlotReservation>>('/api/v1/slot-reservations', payload, {
      idempotencyKey,
    });
  },

  async convertSlotReservation(
    reservationId: string,
    payload: ConvertSlotReservationRequest = {},
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    const res = await apiClient.post<DataEnvelope<AppointmentDto>>(
      `/api/v1/slot-reservations/${encodeURIComponent(reservationId)}/convert`,
      payload,
      { idempotencyKey },
    );
    return { ...res, data: toAppointmentView(res.data) };
  },

  async createAppointment(
    payload: CreateAppointmentRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    const res = await apiClient.post<DataEnvelope<AppointmentDto>>('/api/v1/appointments', payload, {
      idempotencyKey,
    });
    return { ...res, data: toAppointmentView(res.data) };
  },

  async listAffectedAppointments(params?: {
    branchId?: string;
    doctorId?: string;
    resolved?: boolean;
    fromDate?: string;
    toDate?: string;
    page?: number;
    size?: number;
    sort?: 'detectedAt,desc' | 'detectedAt,asc';
  }): Promise<PaginatedResponse<ScheduleAffectedAppointment>> {
    const search = new URLSearchParams();
    if (params?.branchId) search.set('branchId', params.branchId);
    if (params?.doctorId) search.set('doctorId', params.doctorId);
    if (params?.resolved !== undefined) search.set('resolved', String(params.resolved));
    if (params?.fromDate) search.set('fromDate', params.fromDate);
    if (params?.toDate) search.set('toDate', params.toDate);
    if (params?.sort) search.set('sort', params.sort);
    applyPageParams(search, { page: params?.page, pageSize: params?.size ?? 20 });
    const qs = search.toString();
    const res = await apiClient.get<PaginatedData<ScheduleAffectedAppointment>>(
      `/api/v1/affected-appointments${qs ? `?${qs}` : ''}`,
    );
    return {
      ...normalizePage(res),
      items: res.data,
    };
  },

  resolveAffectedAppointment(affectedId: string): Promise<DataEnvelope<ScheduleAffectedAppointment>> {
    return apiClient.post<DataEnvelope<ScheduleAffectedAppointment>>(
      `/api/v1/affected-appointments/${encodeURIComponent(affectedId)}/resolve`,
    );
  },
};
