import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { ApiPage, DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  Appointment,
  AppointmentHistoryEntry,
  CancelAppointmentRequest,
  ConvertSlotReservationRequest,
  CreateAppointmentRequest,
  CreateSlotReservationRequest,
  RescheduleAppointmentRequest,
  SlotAvailabilityItem,
  SlotReservation,
} from '@/api/types';

type AvailabilityGroup = {
  date: string;
  branchId: string;
  doctorId: string;
  slots: { slotId: string; startsAt: string; endsAt: string; remainingCapacity: number }[];
};

const clinicClock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Ho_Chi_Minh',
});

export const appointmentsApi = {
  listAppointments(params?: {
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
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    if (params?.status) search.set('status', params.status);
    if (params?.date) search.set('date', params.date);
    if (params?.patientId) search.set('patientId', params.patientId);
    if (params?.branchId) search.set('branchId', params.branchId);
    if (params?.from) search.set('from', params.from);
    if (params?.to) search.set('to', params.to);
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<Appointment>>(
      `/api/v1/appointments${qs ? `?${qs}` : ''}`,
    );
  },

  getAppointment(appointmentId: string): Promise<DataEnvelope<Appointment>> {
    return apiClient.get<DataEnvelope<Appointment>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}`,
    );
  },

  listAppointmentHistory(
    appointmentId: string,
  ): Promise<PaginatedResponse<AppointmentHistoryEntry>> {
    return apiClient.get<PaginatedResponse<AppointmentHistoryEntry>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/history`,
    );
  },

  rescheduleAppointment(
    appointmentId: string,
    payload: RescheduleAppointmentRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    return apiClient.post<DataEnvelope<Appointment>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/reschedule`,
      payload,
      { idempotencyKey },
    );
  },

  cancelAppointment(
    appointmentId: string,
    payload: CancelAppointmentRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    return apiClient.post<DataEnvelope<Appointment>>(
      `/api/v1/appointments/${encodeURIComponent(appointmentId)}/cancel`,
      payload,
      { idempotencyKey },
    );
  },

  async getSlotAvailability(params: {
    doctorId: string;
    fromDate: string;
    toDate: string;
    branchId?: string;
    specialtyId?: string;
  }): Promise<PaginatedResponse<SlotAvailabilityItem>> {
    const search = new URLSearchParams({
      doctorId: params.doctorId,
      fromDate: params.fromDate,
      toDate: params.toDate,
      size: '100',
    });
    if (params.branchId) search.set('branchId', params.branchId);
    if (params.specialtyId) search.set('specialtyId', params.specialtyId);
    const requestPage = (page: number) => {
      search.set('page', String(page));
      return apiClient.get<ApiPage<AvailabilityGroup>>(
        `/api/v1/slots/availability?${search.toString()}`,
        { skipAuth: true },
      );
    };
    const first = await requestPage(0);
    const groups = [...first.data];
    for (let page = 1; page < first.meta.totalPages; page++) {
      groups.push(...(await requestPage(page)).data);
    }
    const items = groups.flatMap(({ date, doctorId, branchId, slots }): SlotAvailabilityItem[] =>
      slots.map(({ slotId, startsAt, endsAt, remainingCapacity }) => ({
        slotId,
        date,
        doctorId,
        branchId,
        startTime: clinicClock.format(new Date(startsAt)),
        endTime: clinicClock.format(new Date(endsAt)),
        remaining: remainingCapacity,
        status: 'AVAILABLE',
      })),
    );
    return { items, page: 1, pageSize: items.length, total: items.length };
  },

  createSlotReservation(
    payload: CreateSlotReservationRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<SlotReservation>> {
    return apiClient.post<DataEnvelope<SlotReservation>>('/api/v1/slot-reservations', payload, {
      idempotencyKey,
    });
  },

  convertSlotReservation(
    reservationId: string,
    payload: ConvertSlotReservationRequest = {},
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    return apiClient.post<DataEnvelope<Appointment>>(
      `/api/v1/slot-reservations/${encodeURIComponent(reservationId)}/convert`,
      payload,
      { idempotencyKey },
    );
  },

  createAppointment(
    payload: CreateAppointmentRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Appointment>> {
    return apiClient.post<DataEnvelope<Appointment>>('/api/v1/appointments', payload, {
      idempotencyKey,
    });
  },
};
