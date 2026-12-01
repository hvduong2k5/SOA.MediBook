import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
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

  getSlotAvailability(params: {
    doctorId: string;
    fromDate: string;
    toDate: string;
    branchId?: string;
  }): Promise<PaginatedResponse<SlotAvailabilityItem>> {
    const search = new URLSearchParams({
      doctorId: params.doctorId,
      fromDate: params.fromDate,
      toDate: params.toDate,
    });
    if (params.branchId) search.set('branchId', params.branchId);
    return apiClient.get<PaginatedResponse<SlotAvailabilityItem>>(
      `/api/v1/slots/availability?${search.toString()}`,
      { skipAuth: true },
    );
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
