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
import { generateUuid } from '@/lib/correlation';
import { updatedAtHeaders } from '@/api/providerVersion';
import type { DataEnvelope, PaginatedData, PaginatedResponse } from '@/types/common';
import type {
  Branch,
  BranchDto,
  Doctor,
  DoctorAssignment,
  DoctorDto,
  DoctorSpecialty,
  DoctorSpecialtyDto,
  Hospital,
  HospitalDto,
  MedicalService,
  MedicalServiceDto,
  Room,
  RoomDto,
  ServicePrice,
  Specialty,
  SpecialtyDto,
} from '@/api/types';

function toQuery(params?: Record<string, string | number | boolean | undefined>): string {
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

export const adminCatalogApi = {
  // 1-4: Hospitals
  async listHospitals(params?: { keyword?: string }): Promise<PaginatedResponse<Hospital>> {
    const res = await apiClient.get<PaginatedData<HospitalDto>>(
      `/api/v1/provider/hospitals${toQuery({
        keyword: params?.keyword,
        page: 0,
        size: 100,
      })}`,
    );
    return mapCatalogPage(res, toHospital);
  },
  async getHospital(hospitalId: string): Promise<DataEnvelope<Hospital>> {
    const res = await apiClient.get<DataEnvelope<HospitalDto>>(
      `/api/v1/provider/hospitals/${encodeURIComponent(hospitalId)}`,
    );
    return { ...res, data: toHospital(res.data) };
  },
  async createHospital(
    body: { code: string; name: string; status?: 'ACTIVE' | 'INACTIVE' },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Hospital>> {
    const res = await apiClient.post<DataEnvelope<HospitalDto>>('/api/v1/provider/hospitals', {
      hospitalCode: body.code, hospitalName: body.name, status: body.status,
    }, {
      idempotencyKey,
    });
    return { ...res, data: toHospital(res.data) };
  },
  async updateHospital(
    hospitalId: string,
    body: Partial<{ code: string; name: string; status: 'ACTIVE' | 'INACTIVE'; reason: string }>,
    expectedUpdatedAt: string | undefined,
  ): Promise<DataEnvelope<Hospital>> {
    const res = await apiClient.patch<DataEnvelope<HospitalDto>>(
      `/api/v2/provider/hospitals/${encodeURIComponent(hospitalId)}`,
      { hospitalCode: body.code, hospitalName: body.name, status: body.status, reason: body.reason },
      { headers: updatedAtHeaders(expectedUpdatedAt) },
    );
    return { ...res, data: toHospital(res.data) };
  },

  // 5-8: Branches
  async listBranches(params?: {
    hospitalId?: string;
    keyword?: string;
  }): Promise<PaginatedResponse<Branch>> {
    const res = await apiClient.get<PaginatedData<BranchDto>>(
      `/api/v1/provider/branches${toQuery({
        hospitalId: params?.hospitalId,
        keyword: params?.keyword,
        page: 0,
        size: 100,
      })}`,
    );
    return mapCatalogPage(res, toBranch);
  },
  async getBranch(branchId: string): Promise<DataEnvelope<Branch>> {
    const res = await apiClient.get<DataEnvelope<BranchDto>>(
      `/api/v1/provider/branches/${encodeURIComponent(branchId)}`,
    );
    return { ...res, data: toBranch(res.data) };
  },
  async createBranch(
    body: {
      hospitalId: string;
      code: string;
      name: string;
      address: string;
      phone?: string;
      status?: 'ACTIVE' | 'INACTIVE';
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Branch>> {
    const res = await apiClient.post<DataEnvelope<BranchDto>>('/api/v1/provider/branches', {
      hospitalId: body.hospitalId, branchCode: body.code, branchName: body.name,
      addressLine: body.address, phone: body.phone, status: body.status,
    }, {
      idempotencyKey,
    });
    return { ...res, data: toBranch(res.data) };
  },
  async updateBranch(
    branchId: string,
    body: Partial<{
      hospitalId: string;
      code: string;
      name: string;
      address: string;
      phone: string;
      status: 'ACTIVE' | 'INACTIVE';
      reason: string;
    }>,
    expectedUpdatedAt: string | undefined,
  ): Promise<DataEnvelope<Branch>> {
    const res = await apiClient.patch<DataEnvelope<BranchDto>>(
      `/api/v2/provider/branches/${encodeURIComponent(branchId)}`,
      { hospitalId: body.hospitalId, branchCode: body.code, branchName: body.name,
        addressLine: body.address, phone: body.phone, status: body.status, reason: body.reason },
      { headers: updatedAtHeaders(expectedUpdatedAt) },
    );
    return { ...res, data: toBranch(res.data) };
  },

  // 9-12: Specialties
  async listSpecialties(params?: { keyword?: string }): Promise<PaginatedResponse<Specialty>> {
    const groups = await Promise.all(['ACTIVE', 'INACTIVE'].map(async (status) => {
      const items: Specialty[] = [];
      let page = 0;
      while (true) {
        const res = await apiClient.get<PaginatedData<SpecialtyDto>>(
          `/api/v1/provider/specialties${toQuery({ status, keyword: params?.keyword, page, size: 100 })}`,
        );
        const result = mapCatalogPage(res, toSpecialty);
        items.push(...result.items);
        if (!result.items.length || (page + 1) * result.pageSize >= result.total) return items;
        page += 1;
      }
    }));
    const items = [...new Map(groups.flat().map((item) => [item.id, item])).values()];
    return { items, page: 1, pageSize: items.length, total: items.length };
  },
  async getSpecialty(specialtyId: string): Promise<DataEnvelope<Specialty>> {
    const res = await apiClient.get<DataEnvelope<SpecialtyDto>>(
      `/api/v1/provider/specialties/${encodeURIComponent(specialtyId)}`,
    );
    return { ...res, data: toSpecialty(res.data) };
  },
  async createSpecialty(
    body: { code: string; name: string; description?: string; status?: 'ACTIVE' | 'INACTIVE' },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Specialty>> {
    const res = await apiClient.post<DataEnvelope<SpecialtyDto>>('/api/v1/provider/specialties', {
      specialtyCode: body.code, specialtyName: body.name, description: body.description, status: body.status,
    }, {
      idempotencyKey,
    });
    return { ...res, data: toSpecialty(res.data) };
  },
  async updateSpecialty(
    specialtyId: string,
    body: Partial<{ code: string; name: string; description: string; status: 'ACTIVE' | 'INACTIVE'; reason: string }>,
    expectedUpdatedAt: string | undefined,
  ): Promise<DataEnvelope<Specialty>> {
    const res = await apiClient.patch<DataEnvelope<SpecialtyDto>>(
      `/api/v2/provider/specialties/${encodeURIComponent(specialtyId)}`,
      { specialtyCode: body.code, specialtyName: body.name, description: body.description,
        status: body.status, reason: body.reason },
      { headers: updatedAtHeaders(expectedUpdatedAt) },
    );
    return { ...res, data: toSpecialty(res.data) };
  },

  // 13-15: Rooms
  async listRooms(params?: {
    branchId?: string;
    keyword?: string;
  }): Promise<PaginatedResponse<Room>> {
    const res = await apiClient.get<PaginatedData<RoomDto>>(
      `/api/v1/provider/rooms${toQuery({
        branchId: params?.branchId,
        keyword: params?.keyword,
        page: 0,
        size: 100,
      })}`,
    );
    return mapCatalogPage(res, toRoom);
  },
  createRoom(
    body: {
      branchId: string;
      roomCode: string;
      roomName: string;
      floorLabel?: string;
      roomType?: string;
      status?: 'ACTIVE' | 'INACTIVE';
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Room>> {
    return apiClient.post<DataEnvelope<Room>>('/api/v1/provider/rooms', body, {
      idempotencyKey,
    });
  },
  async updateRoom(
    roomId: string,
    body: Partial<{
      branchId: string;
      roomCode: string;
      roomName: string;
      floorLabel: string;
      roomType: string;
      status: 'ACTIVE' | 'INACTIVE';
      reason: string;
    }>,
    expectedUpdatedAt: string | undefined,
  ): Promise<DataEnvelope<Room>> {
    const res = await apiClient.patch<DataEnvelope<RoomDto>>(
      `/api/v2/provider/rooms/${encodeURIComponent(roomId)}`,
      body,
      { headers: updatedAtHeaders(expectedUpdatedAt) },
    );
    return { ...res, data: toRoom(res.data) };
  },

  // 16-20: Doctors & Doctor Specialties
  async listDoctors(params?: {
    branchId?: string;
    specialtyId?: string;
    keyword?: string;
  }): Promise<PaginatedResponse<Doctor>> {
    const res = await apiClient.get<PaginatedData<DoctorDto>>(
      `/api/v1/provider/doctors${toQuery({
        includeInactive: true,
        branchId: params?.branchId,
        specialtyId: params?.specialtyId,
        keyword: params?.keyword,
        page: 0,
        size: 100,
      })}`,
    );
    return mapCatalogPage(res, toDoctor);
  },
  createDoctor(
    body: {
      userId?: string;
      fullName: string;
      title?: string;
      bio?: string;
      experienceYears?: number;
      specialtyIds: string[];
      branchIds: string[];
      status?: 'ACTIVE' | 'INACTIVE';
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Doctor>> {
    return apiClient.post<DataEnvelope<Doctor>>('/api/v1/provider/doctors', body, {
      idempotencyKey,
    });
  },
  updateDoctor(
    doctorId: string,
    body: Partial<{
      userId: string;
      fullName: string;
      title: string;
      bio: string;
      experienceYears: number;
      specialtyIds: string[];
      branchIds: string[];
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<Doctor>> {
    return apiClient.patch<DataEnvelope<Doctor>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}`,
      body,
    );
  },
  async listDoctorSpecialties(doctorId: string): Promise<PaginatedResponse<DoctorSpecialty>> {
    const res = await apiClient.get<PaginatedData<DoctorSpecialtyDto>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}/specialties`,
    );
    return mapCatalogPage(res, toDoctorSpecialty);
  },
  replaceDoctorSpecialties(
    doctorId: string,
    specialtyIds: string[],
  ): Promise<PaginatedResponse<DoctorSpecialty>> {
    return apiClient.put<PaginatedResponse<DoctorSpecialty>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}/specialties`,
      { specialtyIds },
    );
  },

  // 21-24: Doctor Assignments
  listDoctorAssignments(params?: {
    doctorId?: string;
    branchId?: string;
  }): Promise<PaginatedResponse<DoctorAssignment>> {
    return apiClient.get<PaginatedResponse<DoctorAssignment>>(
      `/api/v1/provider/doctor-assignments${toQuery({
        doctorId: params?.doctorId,
        branchId: params?.branchId,
        pageSize: 100,
      })}`,
    );
  },
  createDoctorAssignment(
    body: {
      doctorId: string;
      branchId: string;
      roomId: string;
      specialtyId: string;
      shiftLabel?: string;
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<DoctorAssignment>> {
    return apiClient.post<DataEnvelope<DoctorAssignment>>(
      '/api/v1/provider/doctor-assignments',
      body,
      { idempotencyKey },
    );
  },
  updateDoctorAssignment(
    doctorAssignmentId: string,
    body: Partial<{
      branchId: string;
      roomId: string;
      specialtyId: string;
      shiftLabel: string;
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<DoctorAssignment>> {
    return apiClient.patch<DataEnvelope<DoctorAssignment>>(
      `/api/v1/provider/doctor-assignments/${encodeURIComponent(doctorAssignmentId)}`,
      body,
    );
  },
  deleteDoctorAssignment(doctorAssignmentId: string): Promise<void> {
    return apiClient.delete<void>(
      `/api/v1/provider/doctor-assignments/${encodeURIComponent(doctorAssignmentId)}`,
    );
  },

  // 25-27: Medical Services
  async listMedicalServices(params?: {
    specialtyId?: string;
    keyword?: string;
  }): Promise<PaginatedResponse<MedicalService>> {
    const res = await apiClient.get<PaginatedData<MedicalServiceDto>>(
      `/api/v1/provider/medical-services${toQuery({
        includeInactive: true,
        specialtyId: params?.specialtyId,
        keyword: params?.keyword,
        page: 0,
        size: 100,
      })}`,
    );
    return mapCatalogPage(res, toMedicalService);
  },
  createMedicalService(
    body: {
      code: string;
      name: string;
      specialtyId: string;
      durationMinutes: number;
      priceVnd?: number;
      description?: string;
      status?: 'ACTIVE' | 'INACTIVE';
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<MedicalService>> {
    return apiClient.post<DataEnvelope<MedicalService>>('/api/v1/provider/medical-services', body, {
      idempotencyKey,
    });
  },
  updateMedicalService(
    medicalServiceId: string,
    body: Partial<{
      code: string;
      name: string;
      specialtyId: string;
      durationMinutes: number;
      description: string;
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<MedicalService>> {
    return apiClient.patch<DataEnvelope<MedicalService>>(
      `/api/v1/provider/medical-services/${encodeURIComponent(medicalServiceId)}`,
      body,
    );
  },

  // 28-30: Service Prices (immutable snapshot versions)
  listServicePrices(params?: {
    medicalServiceId?: string;
  }): Promise<PaginatedResponse<ServicePrice>> {
    return apiClient.get<PaginatedResponse<ServicePrice>>(
      `/api/v1/provider/service-prices${toQuery({
        medicalServiceId: params?.medicalServiceId,
        pageSize: 100,
      })}`,
    );
  },
  createServicePrice(
    body: {
      medicalServiceId: string;
      priceVnd: number;
      effectiveFrom: string;
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<ServicePrice>> {
    return apiClient.post<DataEnvelope<ServicePrice>>('/api/v1/provider/service-prices', body, {
      idempotencyKey,
    });
  },
  updateServicePrice(
    servicePriceId: string,
    body: Partial<{ status: 'ACTIVE' | 'ARCHIVED'; effectiveTo: string }>,
  ): Promise<DataEnvelope<ServicePrice>> {
    return apiClient.patch<DataEnvelope<ServicePrice>>(
      `/api/v1/provider/service-prices/${encodeURIComponent(servicePriceId)}`,
      body,
    );
  },
};
