import { apiClient } from '@/api/client';
import { generateUuid } from '@/lib/correlation';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  CreatePatientRequest,
  EmergencyContact,
  PatientAddress,
  PatientContact,
  PatientProfile,
  UpdatePatientRequest,
  UpsertEmergencyContactRequest,
  UpsertPatientAddressRequest,
  UpsertPatientContactRequest,
} from '@/api/types';

export const patientsApi = {
  listPatients(params?: {
    q?: string;
    branchId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<PatientProfile>> {
    const search = new URLSearchParams();
    if (params?.q) search.set('q', params.q);
    if (params?.branchId) search.set('branchId', params.branchId);
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiClient.get<PaginatedResponse<PatientProfile>>(
      `/api/v1/patients${qs ? `?${qs}` : ''}`,
    );
  },

  createPatient(
    payload: CreatePatientRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<PatientProfile>> {
    return apiClient.post<DataEnvelope<PatientProfile>>('/api/v1/patients', payload, {
      idempotencyKey,
    });
  },

  getMe(): Promise<DataEnvelope<PatientProfile>> {
    return apiClient.get<DataEnvelope<PatientProfile>>('/api/v1/patients/me');
  },

  getPatient(patientId: string): Promise<DataEnvelope<PatientProfile>> {
    return apiClient.get<DataEnvelope<PatientProfile>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}`,
    );
  },

  updatePatient(
    patientId: string,
    payload: UpdatePatientRequest,
  ): Promise<DataEnvelope<PatientProfile>> {
    return apiClient.patch<DataEnvelope<PatientProfile>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}`,
      payload,
    );
  },

  listContacts(patientId: string): Promise<PaginatedResponse<PatientContact>> {
    return apiClient.get<PaginatedResponse<PatientContact>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/contacts`,
    );
  },

  createContact(
    patientId: string,
    payload: UpsertPatientContactRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<PatientContact>> {
    return apiClient.post<DataEnvelope<PatientContact>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/contacts`,
      payload,
      { idempotencyKey },
    );
  },

  updateContact(
    patientId: string,
    contactId: string,
    payload: Partial<UpsertPatientContactRequest>,
  ): Promise<DataEnvelope<PatientContact>> {
    return apiClient.patch<DataEnvelope<PatientContact>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/contacts/${encodeURIComponent(contactId)}`,
      payload,
    );
  },

  deleteContact(patientId: string, contactId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/contacts/${encodeURIComponent(contactId)}`,
    );
  },

  listAddresses(patientId: string): Promise<PaginatedResponse<PatientAddress>> {
    return apiClient.get<PaginatedResponse<PatientAddress>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/addresses`,
    );
  },

  createAddress(
    patientId: string,
    payload: UpsertPatientAddressRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<PatientAddress>> {
    return apiClient.post<DataEnvelope<PatientAddress>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/addresses`,
      payload,
      { idempotencyKey },
    );
  },

  updateAddress(
    patientId: string,
    addressId: string,
    payload: Partial<UpsertPatientAddressRequest>,
  ): Promise<DataEnvelope<PatientAddress>> {
    return apiClient.patch<DataEnvelope<PatientAddress>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/addresses/${encodeURIComponent(addressId)}`,
      payload,
    );
  },

  deleteAddress(patientId: string, addressId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/addresses/${encodeURIComponent(addressId)}`,
    );
  },

  listEmergencyContacts(patientId: string): Promise<PaginatedResponse<EmergencyContact>> {
    return apiClient.get<PaginatedResponse<EmergencyContact>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts`,
    );
  },

  createEmergencyContact(
    patientId: string,
    payload: UpsertEmergencyContactRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<EmergencyContact>> {
    return apiClient.post<DataEnvelope<EmergencyContact>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts`,
      payload,
      { idempotencyKey },
    );
  },

  updateEmergencyContact(
    patientId: string,
    emergencyContactId: string,
    payload: Partial<UpsertEmergencyContactRequest>,
  ): Promise<DataEnvelope<EmergencyContact>> {
    return apiClient.patch<DataEnvelope<EmergencyContact>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts/${encodeURIComponent(emergencyContactId)}`,
      payload,
    );
  },

  deleteEmergencyContact(patientId: string, emergencyContactId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts/${encodeURIComponent(emergencyContactId)}`,
    );
  },
};
