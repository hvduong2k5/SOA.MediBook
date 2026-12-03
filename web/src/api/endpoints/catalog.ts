import { apiClient } from '@/api/client';
import type { DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  Branch,
  Doctor,
  DoctorSchedule,
  DoctorSpecialty,
  Hospital,
  MedicalService,
  ProviderAvailabilitySlot,
  Room,
  Specialty,
} from '@/api/types';

export interface PaginationParams {
  page?: number;
  pageSize?: number;
}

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

export const catalogApi = {
  listHospitals(params?: PaginationParams): Promise<PaginatedResponse<Hospital>> {
    return apiClient.get<PaginatedResponse<Hospital>>(
      `/api/v1/provider/hospitals${toQuery({ page: params?.page, pageSize: params?.pageSize })}`,
      { skipAuth: true },
    );
  },

  listBranches(
    params?: PaginationParams & { hospitalId?: string },
  ): Promise<PaginatedResponse<Branch>> {
    return apiClient.get<PaginatedResponse<Branch>>(
      `/api/v1/provider/branches${toQuery({
        page: params?.page,
        pageSize: params?.pageSize,
        hospitalId: params?.hospitalId,
      })}`,
      { skipAuth: true },
    );
  },

  listSpecialties(
    params?: PaginationParams & { keyword?: string },
  ): Promise<PaginatedResponse<Specialty>> {
    return apiClient.get<PaginatedResponse<Specialty>>(
      `/api/v1/provider/specialties${toQuery({
        page: params?.page,
        pageSize: params?.pageSize,
        keyword: params?.keyword,
      })}`,
      { skipAuth: true },
    );
  },

  getSpecialty(specialtyId: string): Promise<DataEnvelope<Specialty>> {
    return apiClient.get<DataEnvelope<Specialty>>(
      `/api/v1/provider/specialties/${encodeURIComponent(specialtyId)}`,
      { skipAuth: true },
    );
  },

  listDoctors(
    params?: PaginationParams & { branchId?: string; specialtyId?: string; keyword?: string },
  ): Promise<PaginatedResponse<Doctor>> {
    return apiClient.get<PaginatedResponse<Doctor>>(
      `/api/v1/provider/doctors${toQuery({
        page: params?.page,
        pageSize: params?.pageSize,
        branchId: params?.branchId,
        specialtyId: params?.specialtyId,
        keyword: params?.keyword,
      })}`,
      { skipAuth: true },
    );
  },

  getDoctor(doctorId: string): Promise<DataEnvelope<Doctor>> {
    return apiClient.get<DataEnvelope<Doctor>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}`,
      { skipAuth: true },
    );
  },

  // Contract chỉ khai báo path param doctorId (không có page/size) cho operation này.
  listDoctorSpecialties(doctorId: string): Promise<PaginatedResponse<DoctorSpecialty>> {
    return apiClient.get<PaginatedResponse<DoctorSpecialty>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}/specialties`,
      { skipAuth: true },
    );
  },

  listDoctorSchedules(params: {
    doctorId: string;
    branchId?: string;
    from?: string;
    to?: string;
    status?: 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
  }): Promise<PaginatedResponse<DoctorSchedule>> {
    return apiClient.get<PaginatedResponse<DoctorSchedule>>(
      `/api/v1/provider/doctor-schedules${toQuery({
        // Contract đánh số trang từ 0; bỏ trống `page` để dùng mặc định trang đầu.
        size: 100,
        doctorId: params.doctorId,
        branchId: params.branchId,
        from: params.from,
        to: params.to,
        status: params.status,
      })}`,
      { skipAuth: true },
    );
  },

  listMedicalServices(
    params?: PaginationParams & { specialtyId?: string; keyword?: string },
  ): Promise<PaginatedResponse<MedicalService>> {
    return apiClient.get<PaginatedResponse<MedicalService>>(
      `/api/v1/provider/medical-services${toQuery({
        page: params?.page,
        pageSize: params?.pageSize,
        specialtyId: params?.specialtyId,
        keyword: params?.keyword,
      })}`,
      { skipAuth: true },
    );
  },

  listRooms(params?: { branchId?: string }): Promise<PaginatedResponse<Room>> {
    return apiClient.get<PaginatedResponse<Room>>(
      `/api/v1/provider/rooms${toQuery({
        size: 100,
        branchId: params?.branchId,
      })}`,
      { skipAuth: true },
    );
  },

  getProviderAvailability(params?: {
    doctorId?: string;
    branchId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<PaginatedResponse<ProviderAvailabilitySlot>> {
    return apiClient.get<PaginatedResponse<ProviderAvailabilitySlot>>(
      `/api/v1/provider/resources/availability${toQuery({
        doctorId: params?.doctorId,
        branchId: params?.branchId,
        fromDate: params?.fromDate,
        toDate: params?.toDate,
      })}`,
      { skipAuth: true },
    );
  },
};
