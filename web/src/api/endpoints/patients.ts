import { apiClient } from '@/api/client';
import { applyPageParams, normalizePage } from '@/api/pagination';
import { generateUuid } from '@/lib/correlation';
import type { DataEnvelope, PaginatedData, PaginatedResponse } from '@/types/common';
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

interface ContractPatientDto {
  patientId?: string;
  id?: string;
  userId?: string | null;
  branchId?: string;
  patientCode: string;
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
  fullName?: string;
  dateOfBirth?: string | null;
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
  profileStatus?: 'ACTIVE' | 'INACTIVE' | 'PENDING_VERIFICATION';
  status?: 'ACTIVE' | 'INACTIVE';
  phone?: string;
  address?: string;
}

interface ContractContactDto {
  contactId?: string;
  id?: string;
  patientId: string;
  contactType?: 'PHONE' | 'EMAIL';
  type?: 'PHONE' | 'EMAIL';
  contactValue?: string;
  value?: string;
  label?: string;
  isPrimary?: boolean;
}

interface ContractAddressDto {
  addressId?: string;
  id?: string;
  patientId: string;
  addressType?: 'HOME' | 'MAILING' | 'OTHER';
  addressLine?: string;
  line1?: string;
  ward?: string | null;
  district?: string | null;
  province?: string | null;
  city?: string;
  isPrimary?: boolean;
}

interface ContractEmergencyDto {
  emergencyContactId?: string;
  id?: string;
  patientId: string;
  fullName: string;
  relationship?: string | null;
  phone: string;
  isPrimary?: boolean;
}

function splitVietnameseName(fullName: string): {
  firstName: string;
  middleName?: string;
  lastName: string;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { firstName: '', lastName: '' };
  }
  if (parts.length === 1) {
    return { firstName: parts[0]!, lastName: parts[0]! };
  }
  if (parts.length === 2) {
    return { lastName: parts[0]!, firstName: parts[1]! };
  }
  return {
    lastName: parts[0]!,
    middleName: parts.slice(1, -1).join(' '),
    firstName: parts[parts.length - 1]!,
  };
}

function toPatientView(raw: ContractPatientDto): PatientProfile {
  const fullName =
    raw.fullName?.trim() ||
    [raw.lastName, raw.middleName, raw.firstName].filter(Boolean).join(' ');
  const gender = raw.gender === 'UNKNOWN' ? 'OTHER' : raw.gender;
  const status = raw.status ?? (raw.profileStatus === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
  return {
    id: raw.patientId ?? raw.id ?? '',
    userId: raw.userId ?? null,
    branchId: raw.branchId,
    patientCode: raw.patientCode,
    fullName,
    dateOfBirth: raw.dateOfBirth ?? undefined,
    gender,
    phone: raw.phone,
    address: raw.address,
    status,
  };
}

function toContactView(raw: ContractContactDto): PatientContact {
  return {
    id: raw.contactId ?? raw.id ?? '',
    patientId: raw.patientId,
    type: raw.contactType ?? raw.type ?? 'PHONE',
    value: raw.contactValue ?? raw.value ?? '',
    label: raw.label,
    isPrimary: Boolean(raw.isPrimary),
  };
}

function toAddressView(raw: ContractAddressDto): PatientAddress {
  return {
    id: raw.addressId ?? raw.id ?? '',
    patientId: raw.patientId,
    line1: raw.addressLine ?? raw.line1 ?? '',
    ward: raw.ward ?? undefined,
    district: raw.district ?? undefined,
    city: raw.province ?? raw.city ?? '',
    isPrimary: Boolean(raw.isPrimary),
  };
}

function toEmergencyView(raw: ContractEmergencyDto): EmergencyContact {
  return {
    id: raw.emergencyContactId ?? raw.id ?? '',
    patientId: raw.patientId,
    fullName: raw.fullName,
    relationship: raw.relationship ?? '',
    phone: raw.phone,
    isPrimary: raw.isPrimary,
  };
}

function normalizeListEnvelope<TRaw, TView>(
  res: PaginatedData<TRaw> | PaginatedResponse<TRaw>,
  mapper: (item: TRaw) => TView,
): PaginatedResponse<TView> {
  if ('data' in res && Array.isArray(res.data)) {
    return normalizePage({
      data: res.data.map(mapper),
      meta: res.meta,
      requestId: res.requestId,
    });
  }
  const legacy = res as PaginatedResponse<TRaw>;
  return {
    ...legacy,
    items: (legacy.items ?? []).map(mapper),
  };
}

export const patientsApi = {
  async listPatients(params?: {
    q?: string;
    branchId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResponse<PatientProfile>> {
    const search = new URLSearchParams();
    if (params?.q) search.set('keyword', params.q);
    applyPageParams(search, params);
    const qs = search.toString();
    const res = await apiClient.get<
      PaginatedData<ContractPatientDto> | PaginatedResponse<ContractPatientDto>
    >(`/api/v1/patients${qs ? `?${qs}` : ''}`);
    return normalizeListEnvelope(res, toPatientView);
  },

  async createPatient(
    payload: CreatePatientRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<PatientProfile>> {
    const nameParts = splitVietnameseName(payload.fullName);
    const body = {
      ...nameParts,
      ...(payload.userId ? { userId: payload.userId } : {}),
      ...(payload.dateOfBirth ? { dateOfBirth: payload.dateOfBirth } : {}),
      ...(payload.gender ? { gender: payload.gender } : {}),
    };
    const res = await apiClient.post<DataEnvelope<ContractPatientDto>>('/api/v1/patients', body, {
      idempotencyKey,
    });
    const created = toPatientView(res.data);

    if (created.id && payload.phone?.trim()) {
      try {
        await patientsApi.createContact(created.id, {
          type: 'PHONE',
          value: payload.phone.trim(),
          isPrimary: true,
        });
        created.phone = payload.phone.trim();
      } catch {
        // Keep created patient response even if follow-up contact creation fails
      }
    }
    if (created.id && payload.address?.trim()) {
      try {
        await patientsApi.createAddress(created.id, {
          line1: payload.address.trim(),
          city: 'TP. Hồ Chí Minh',
          isPrimary: true,
        });
        created.address = payload.address.trim();
      } catch {
        // Keep created patient response even if follow-up address creation fails
      }
    }

    return { ...res, data: created };
  },

  async getMe(): Promise<DataEnvelope<PatientProfile>> {
    const res = await apiClient.get<DataEnvelope<ContractPatientDto>>('/api/v1/patients/me');
    return { ...res, data: toPatientView(res.data) };
  },

  async getPatient(patientId: string): Promise<DataEnvelope<PatientProfile>> {
    const res = await apiClient.get<DataEnvelope<ContractPatientDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}`,
    );
    return { ...res, data: toPatientView(res.data) };
  },

  async updatePatient(
    patientId: string,
    payload: UpdatePatientRequest,
  ): Promise<DataEnvelope<PatientProfile>> {
    const nameParts = payload.fullName?.trim()
      ? splitVietnameseName(payload.fullName)
      : {};
    const body = {
      ...nameParts,
      ...(payload.dateOfBirth !== undefined ? { dateOfBirth: payload.dateOfBirth } : {}),
      ...(payload.gender !== undefined ? { gender: payload.gender } : {}),
    };
    const res = await apiClient.patch<DataEnvelope<ContractPatientDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}`,
      body,
    );
    return { ...res, data: toPatientView(res.data) };
  },

  async listContacts(patientId: string): Promise<PaginatedResponse<PatientContact>> {
    const res = await apiClient.get<
      PaginatedData<ContractContactDto> | PaginatedResponse<ContractContactDto>
    >(`/api/v1/patients/${encodeURIComponent(patientId)}/contacts`);
    return normalizeListEnvelope(res, toContactView);
  },

  async createContact(
    patientId: string,
    payload: UpsertPatientContactRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<PatientContact>> {
    const body = {
      contactType: payload.type,
      contactValue: payload.value,
      ...(payload.isPrimary !== undefined ? { isPrimary: payload.isPrimary } : {}),
    };
    const res = await apiClient.post<DataEnvelope<ContractContactDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/contacts`,
      body,
      { idempotencyKey },
    );
    return { ...res, data: toContactView(res.data) };
  },

  async updateContact(
    patientId: string,
    contactId: string,
    payload: Partial<UpsertPatientContactRequest>,
  ): Promise<DataEnvelope<PatientContact>> {
    const body = {
      ...(payload.type !== undefined ? { contactType: payload.type } : {}),
      ...(payload.value !== undefined ? { contactValue: payload.value } : {}),
      ...(payload.isPrimary !== undefined ? { isPrimary: payload.isPrimary } : {}),
    };
    const res = await apiClient.patch<DataEnvelope<ContractContactDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/contacts/${encodeURIComponent(contactId)}`,
      body,
    );
    return { ...res, data: toContactView(res.data) };
  },

  deleteContact(patientId: string, contactId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/contacts/${encodeURIComponent(contactId)}`,
    );
  },

  async listAddresses(patientId: string): Promise<PaginatedResponse<PatientAddress>> {
    const res = await apiClient.get<
      PaginatedData<ContractAddressDto> | PaginatedResponse<ContractAddressDto>
    >(`/api/v1/patients/${encodeURIComponent(patientId)}/addresses`);
    return normalizeListEnvelope(res, toAddressView);
  },

  async createAddress(
    patientId: string,
    payload: UpsertPatientAddressRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<PatientAddress>> {
    const body = {
      addressType: 'HOME' as const,
      addressLine: payload.line1,
      ...(payload.ward ? { ward: payload.ward } : {}),
      ...(payload.district ? { district: payload.district } : {}),
      ...(payload.city ? { province: payload.city } : {}),
      ...(payload.isPrimary !== undefined ? { isPrimary: payload.isPrimary } : {}),
    };
    const res = await apiClient.post<DataEnvelope<ContractAddressDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/addresses`,
      body,
      { idempotencyKey },
    );
    return { ...res, data: toAddressView(res.data) };
  },

  async updateAddress(
    patientId: string,
    addressId: string,
    payload: Partial<UpsertPatientAddressRequest>,
  ): Promise<DataEnvelope<PatientAddress>> {
    const body = {
      ...(payload.line1 !== undefined ? { addressLine: payload.line1 } : {}),
      ...(payload.ward !== undefined ? { ward: payload.ward } : {}),
      ...(payload.district !== undefined ? { district: payload.district } : {}),
      ...(payload.city !== undefined ? { province: payload.city } : {}),
      ...(payload.isPrimary !== undefined ? { isPrimary: payload.isPrimary } : {}),
    };
    const res = await apiClient.patch<DataEnvelope<ContractAddressDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/addresses/${encodeURIComponent(addressId)}`,
      body,
    );
    return { ...res, data: toAddressView(res.data) };
  },

  deleteAddress(patientId: string, addressId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/addresses/${encodeURIComponent(addressId)}`,
    );
  },

  async listEmergencyContacts(patientId: string): Promise<PaginatedResponse<EmergencyContact>> {
    const res = await apiClient.get<
      PaginatedData<ContractEmergencyDto> | PaginatedResponse<ContractEmergencyDto>
    >(`/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts`);
    return normalizeListEnvelope(res, toEmergencyView);
  },

  async createEmergencyContact(
    patientId: string,
    payload: UpsertEmergencyContactRequest,
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<EmergencyContact>> {
    const body = {
      fullName: payload.fullName,
      relationship: payload.relationship,
      phone: payload.phone,
    };
    const res = await apiClient.post<DataEnvelope<ContractEmergencyDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts`,
      body,
      { idempotencyKey },
    );
    return { ...res, data: toEmergencyView(res.data) };
  },

  async updateEmergencyContact(
    patientId: string,
    emergencyContactId: string,
    payload: Partial<UpsertEmergencyContactRequest>,
  ): Promise<DataEnvelope<EmergencyContact>> {
    const body = {
      ...(payload.fullName !== undefined ? { fullName: payload.fullName } : {}),
      ...(payload.relationship !== undefined ? { relationship: payload.relationship } : {}),
      ...(payload.phone !== undefined ? { phone: payload.phone } : {}),
    };
    const res = await apiClient.patch<DataEnvelope<ContractEmergencyDto>>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts/${encodeURIComponent(emergencyContactId)}`,
      body,
    );
    return { ...res, data: toEmergencyView(res.data) };
  },

  deleteEmergencyContact(patientId: string, emergencyContactId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/patients/${encodeURIComponent(patientId)}/emergency-contacts/${encodeURIComponent(emergencyContactId)}`,
    );
  },
};
