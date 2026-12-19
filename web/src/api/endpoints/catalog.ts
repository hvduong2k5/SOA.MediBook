import { apiClient } from '@/api/client';
import {
  mapCatalogPage,
  toBranch,
  toDoctor,
  toDoctorSpecialty,
  toHospital,
  toMedicalService,
  toRoom,
  toSpecialty,
} from '@/api/catalogMappers';
import { applyPageParams, normalizePage } from '@/api/pagination';
import type { PageParams } from '@/api/pagination';
import type { DataEnvelope, PaginatedData, PaginatedResponse } from '@/types/common';
import type {
  Branch,
  BranchDto,
  Doctor,
  DoctorDto,
  DoctorSchedule,
  DoctorSpecialty,
  DoctorSpecialtyDto,
  Hospital,
  HospitalDto,
  MedicalService,
  MedicalServiceDto,
  Room,
  RoomDto,
  Specialty,
  SpecialtyDto,
} from '@/api/types';

export interface PaginationParams {
  /** UI page, 1-based. */
  page?: number;
  pageSize?: number;
}

type QueryValue = string | number | undefined;

function toQuery(extra?: Record<string, QueryValue>, pageParams?: PageParams): string {
  const search = new URLSearchParams();
  applyPageParams(search, pageParams);
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== '') {
        search.set(key, String(value));
      }
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export const catalogApi = {
  async listHospitals(params?: PaginationParams): Promise<PaginatedResponse<Hospital>> {
    const res = await apiClient.get<PaginatedData<HospitalDto>>(
      `/api/v1/provider/hospitals${toQuery(undefined, params)}`,
      { skipAuth: true },
    );
    return mapCatalogPage(res, toHospital);
  },

  async listBranches(
    params?: PaginationParams & { hospitalId?: string; keyword?: string; province?: string; district?: string },
  ): Promise<PaginatedResponse<Branch>> {
    const res = await apiClient.get<PaginatedData<BranchDto>>(
      `/api/v1/provider/branches${toQuery({ hospitalId: params?.hospitalId, keyword: params?.keyword, province: params?.province, district: params?.district }, params)}`,
      { skipAuth: true },
    );
    return mapCatalogPage(res, toBranch);
  },

  async listAllBranches(): Promise<Branch[]> {
    const items: Branch[] = [];
    let page = 1;
    while (true) {
      const result = await catalogApi.listBranches({ page, pageSize: 100 });
      items.push(...result.items);
      if (!result.items.length || page * result.pageSize >= result.total) return items;
      page += 1;
    }
  },

  async listSpecialties(
    params?: PaginationParams & { keyword?: string },
  ): Promise<PaginatedResponse<Specialty>> {
    const res = await apiClient.get<PaginatedData<SpecialtyDto>>(
      `/api/v1/provider/specialties${toQuery({ keyword: params?.keyword }, params)}`,
      { skipAuth: true },
    );
    return mapCatalogPage(res, toSpecialty);
  },

  async getSpecialty(specialtyId: string): Promise<DataEnvelope<Specialty>> {
    const res = await apiClient.get<DataEnvelope<SpecialtyDto>>(
      `/api/v1/provider/specialties/${encodeURIComponent(specialtyId)}`,
      { skipAuth: true },
    );
    return { ...res, data: toSpecialty(res.data) };
  },

  async listDoctors(
    params?: PaginationParams & { branchId?: string; specialtyId?: string; keyword?: string },
  ): Promise<PaginatedResponse<Doctor>> {
    const res = await apiClient.get<PaginatedData<DoctorDto>>(
      `/api/v1/provider/doctors${toQuery(
        {
          branchId: params?.branchId,
          specialtyId: params?.specialtyId,
          keyword: params?.keyword,
        },
        params,
      )}`,
      { skipAuth: true },
    );
    return mapCatalogPage(res, toDoctor);
  },

  async getDoctor(doctorId: string): Promise<DataEnvelope<Doctor>> {
    const res = await apiClient.get<DataEnvelope<DoctorDto>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}`,
      { skipAuth: true },
    );
    return { ...res, data: toDoctor(res.data) };
  },

  // Contract chỉ khai báo path param doctorId (không có page/size) cho operation này.
  async listDoctorSpecialties(doctorId: string): Promise<PaginatedResponse<DoctorSpecialty>> {
    const res = await apiClient.get<PaginatedData<DoctorSpecialtyDto>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}/specialties`,
      { skipAuth: true },
    );
    return mapCatalogPage(res, toDoctorSpecialty);
  },

  async listDoctorSchedules(params: {
    doctorId: string;
    branchId?: string;
    from?: string;
    to?: string;
    status?: 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
  }): Promise<PaginatedResponse<DoctorSchedule>> {
    const items: DoctorSchedule[] = [];
    let page = 0;
    while (true) {
      const res = await apiClient.get<PaginatedData<DoctorSchedule>>(
      `/api/v1/provider/doctor-schedules${toQuery({
        doctorId: params.doctorId,
        branchId: params.branchId,
        from: params.from,
        to: params.to,
        status: params.status,
        page,
        size: 100,
      })}`,
      { skipAuth: true },
    );
      const result = normalizePage(res);
      items.push(...result.items);
      if (!result.items.length || (page + 1) * result.pageSize >= result.total) {
        return { items, page: 1, pageSize: items.length, total: items.length };
      }
      page += 1;
    }
  },

  async listMedicalServices(
    params?: PaginationParams & { specialtyId?: string; keyword?: string; branchId?: string },
  ): Promise<PaginatedResponse<MedicalService>> {
    const res = await apiClient.get<PaginatedData<MedicalServiceDto>>(
      `/api/v1/provider/medical-services${toQuery(
        { specialtyId: params?.specialtyId, keyword: params?.keyword, branchId: params?.branchId },
        params,
      )}`,
      { skipAuth: true },
    );
    return mapCatalogPage(res, toMedicalService);
  },

  async listRooms(params?: { branchId?: string }): Promise<PaginatedResponse<Room>> {
    const res = await apiClient.get<PaginatedData<RoomDto>>(
      `/api/v1/provider/rooms${toQuery({ branchId: params?.branchId }, { pageSize: 100 })}`,
      { skipAuth: true },
    );
    return mapCatalogPage(res, toRoom);
  },
};
