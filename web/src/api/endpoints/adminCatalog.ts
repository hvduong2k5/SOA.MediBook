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
        includeInactive: true,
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
  createHospital(
    body: { code: string; name: string; status?: 'ACTIVE' | 'INACTIVE' },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Hospital>> {
    return apiClient.post<DataEnvelope<Hospital>>('/api/v1/provider/hospitals', body, {
      idempotencyKey,
    });
  },
  updateHospital(
    hospitalId: string,
    body: Partial<{ code: string; name: string; status: 'ACTIVE' | 'INACTIVE' }>,
  ): Promise<DataEnvelope<Hospital>> {
    return apiClient.patch<DataEnvelope<Hospital>>(
      `/api/v1/provider/hospitals/${encodeURIComponent(hospitalId)}`,
      body,
    );
  },

  // 5-8: Branches
  async listBranches(params?: {
    hospitalId?: string;
    keyword?: string;
  }): Promise<PaginatedResponse<Branch>> {
    const res = await apiClient.get<PaginatedData<BranchDto>>(
      `/api/v1/provider/branches${toQuery({
        includeInactive: true,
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
  createBranch(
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
    return apiClient.post<DataEnvelope<Branch>>('/api/v1/provider/branches', body, {
      idempotencyKey,
    });
  },
  updateBranch(
    branchId: string,
    body: Partial<{
      hospitalId: string;
      code: string;
      name: string;
      address: string;
      phone: string;
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<Branch>> {
    return apiClient.patch<DataEnvelope<Branch>>(
      `/api/v1/provider/branches/${encodeURIComponent(branchId)}`,
      body,
    );
  },

  // 9-12: Specialties
  async listSpecialties(params?: { keyword?: string }): Promise<PaginatedResponse<Specialty>> {
    const res = await apiClient.get<PaginatedData<SpecialtyDto>>(
      `/api/v1/provider/specialties${toQuery({
        includeInactive: true,
        keyword: params?.keyword,
        page: 0,
        size: 100,
      })}`,
    );
    return mapCatalogPage(res, toSpecialty);
  },
  async getSpecialty(specialtyId: string): Promise<DataEnvelope<Specialty>> {
    const res = await apiClient.get<DataEnvelope<SpecialtyDto>>(
      `/api/v1/provider/specialties/${encodeURIComponent(specialtyId)}`,
    );
    return { ...res, data: toSpecialty(res.data) };
  },
  createSpecialty(
    body: { code: string; name: string; description?: string; status?: 'ACTIVE' | 'INACTIVE' },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<Specialty>> {
    return apiClient.post<DataEnvelope<Specialty>>('/api/v1/provider/specialties', body, {
      idempotencyKey,
    });
  },
  updateSpecialty(
    specialtyId: string,
    body: Partial<{ code: string; name: string; description: string; status: 'ACTIVE' | 'INACTIVE' }>,
  ): Promise<DataEnvelope<Specialty>> {
    return apiClient.patch<DataEnvelope<Specialty>>(
      `/api/v1/provider/specialties/${encodeURIComponent(specialtyId)}`,
      body,
    );
  },

  // 13-15: Rooms
  async listRooms(params?: {
    branchId?: string;
    keyword?: string;
  }): Promise<PaginatedResponse<Room>> {
    const res = await apiClient.get<PaginatedData<RoomDto>>(
      `/api/v1/provider/rooms${toQuery({
        includeInactive: true,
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
  updateRoom(
    roomId: string,
    body: Partial<{
      branchId: string;
      roomCode: string;
      roomName: string;
      floorLabel: string;
      roomType: string;
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<Room>> {
    return apiClient.patch<DataEnvelope<Room>>(
      `/api/v1/provider/rooms/${encodeURIComponent(roomId)}`,
      body,
    );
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
