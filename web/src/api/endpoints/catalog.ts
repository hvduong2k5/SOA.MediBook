import { apiClient } from '@/api/client';
import type { ApiPage, DataEnvelope, PaginatedResponse } from '@/types/common';
import type {
  Branch,
  Doctor,
  DoctorSchedule,
  DoctorSpecialty,
  Hospital,
  MedicalService,
  Specialty,
} from '@/api/types';

export interface PaginationParams {
  page?: number;
  pageSize?: number;
}

type HospitalDto = {
  hospitalId: string;
  hospitalCode: string;
  hospitalName: string;
  status: Hospital['status'];
};
type BranchDto = {
  branchId: string;
  hospitalId: string;
  branchCode: string;
  branchName: string;
  addressLine?: string;
  phone?: string;
  status: Branch['status'];
};
type SpecialtyDto = {
  specialtyId: string;
  specialtyCode: string;
  specialtyName: string;
  description?: string;
  status: Specialty['status'];
};
type DoctorDto = {
  doctorId: string;
  firstName: string;
  lastName: string;
  displayName?: string;
  academicTitle?: string;
  qualification?: string;
  biography?: string;
  workStatus: Doctor['status'];
};
type MedicalServiceDto = {
  medicalServiceId: string;
  serviceCode: string;
  serviceName: string;
  specialtyId?: string;
  defaultDurationMinutes?: number;
  description?: string;
  status: MedicalService['status'];
};

function providerPagination(params?: PaginationParams) {
  return { page: params?.page === undefined ? undefined : params.page - 1, size: params?.pageSize };
}

function providerList<T, U>(
  path: string,
  params: Record<string, string | number | undefined> | undefined,
  mapItem: (item: T) => U,
): Promise<PaginatedResponse<U>> {
  return apiClient
    .get<ApiPage<T>>(`/api/v1/provider/${path}${toQuery(params)}`, { skipAuth: true })
    .then(({ data, meta }) => ({
      items: data.map(mapItem),
      page: meta.page + 1,
      pageSize: meta.size,
      total: meta.totalElements,
    }));
}

function toSpecialty(dto: SpecialtyDto): Specialty {
  return {
    id: dto.specialtyId,
    code: dto.specialtyCode,
    name: dto.specialtyName,
    description: dto.description,
    status: dto.status,
  };
}

function toDoctor(dto: DoctorDto): Doctor {
  return {
    id: dto.doctorId,
    fullName: dto.displayName || `${dto.lastName} ${dto.firstName}`.trim(),
    title: dto.academicTitle || dto.qualification,
    bio: dto.biography,
    status: dto.workStatus,
  };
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
    return providerList('hospitals', providerPagination(params), (dto: HospitalDto) => ({
      id: dto.hospitalId,
      code: dto.hospitalCode,
      name: dto.hospitalName,
      status: dto.status,
    }));
  },

  listBranches(
    params?: PaginationParams & {
      hospitalId?: string;
      keyword?: string;
      province?: string;
      district?: string;
    },
  ): Promise<PaginatedResponse<Branch>> {
    return providerList(
      'branches',
      {
        ...providerPagination(params),
        hospitalId: params?.hospitalId,
        keyword: params?.keyword,
        province: params?.province,
        district: params?.district,
      },
      (dto: BranchDto) => ({
        id: dto.branchId,
        hospitalId: dto.hospitalId,
        code: dto.branchCode,
        name: dto.branchName,
        address: dto.addressLine ?? '',
        phone: dto.phone,
        status: dto.status,
      }),
    );
  },

  listSpecialties(
    params?: PaginationParams & { keyword?: string },
  ): Promise<PaginatedResponse<Specialty>> {
    return providerList(
      'specialties',
      { ...providerPagination(params), keyword: params?.keyword },
      toSpecialty,
    );
  },

  getSpecialty(specialtyId: string): Promise<DataEnvelope<Specialty>> {
    return apiClient
      .get<DataEnvelope<SpecialtyDto>>(
        `/api/v1/provider/specialties/${encodeURIComponent(specialtyId)}`,
        { skipAuth: true },
      )
      .then((result) => ({ ...result, data: toSpecialty(result.data) }));
  },

  listDoctors(
    params?: PaginationParams & { branchId?: string; specialtyId?: string; keyword?: string },
  ): Promise<PaginatedResponse<Doctor>> {
    return providerList(
      'doctors',
      {
        ...providerPagination(params),
        branchId: params?.branchId,
        specialtyId: params?.specialtyId,
        keyword: params?.keyword,
      },
      toDoctor,
    );
  },

  getDoctor(doctorId: string): Promise<DataEnvelope<Doctor>> {
    return apiClient
      .get<DataEnvelope<DoctorDto>>(`/api/v1/provider/doctors/${encodeURIComponent(doctorId)}`, {
        skipAuth: true,
      })
      .then((result) => ({ ...result, data: toDoctor(result.data) }));
  },

  // Contract chỉ khai báo path param doctorId (không có page/size) cho operation này.
  listDoctorSpecialties(doctorId: string): Promise<PaginatedResponse<DoctorSpecialty>> {
    return providerList(
      `doctors/${encodeURIComponent(doctorId)}/specialties`,
      undefined,
      (item: DoctorSpecialty) => item,
    );
  },

  listDoctorSchedules(params: {
    doctorId: string;
    branchId?: string;
    from?: string;
    to?: string;
    status?: 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
  }): Promise<PaginatedResponse<DoctorSchedule>> {
    return providerList(
      'doctor-schedules',
      { size: 100, ...params },
      (item: DoctorSchedule) => item,
    );
  },

  listMedicalServices(
    params?: PaginationParams & { specialtyId?: string; keyword?: string; branchId?: string },
  ): Promise<PaginatedResponse<MedicalService>> {
    return providerList(
      'medical-services',
      {
        ...providerPagination(params),
        specialtyId: params?.specialtyId,
        keyword: params?.keyword,
        branchId: params?.branchId,
      },
      (dto: MedicalServiceDto) => ({
        id: dto.medicalServiceId,
        code: dto.serviceCode,
        name: dto.serviceName,
        specialtyId: dto.specialtyId,
        durationMinutes: dto.defaultDurationMinutes,
        description: dto.description,
        status: dto.status,
      }),
    );
  },
};
