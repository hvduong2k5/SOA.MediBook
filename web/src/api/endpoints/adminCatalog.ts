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
import { splitVietnameseName } from '@/lib/vietnameseName';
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

type RawRecord = Record<string, unknown>;

/**
 * Doctor DTO has no `middleName`, so keep họ + đệm in `lastName` and the given
 * name in `firstName`: joining [lastName, firstName] restores "Họ Đệm Tên".
 */
function splitDoctorName(fullName: string): { firstName: string; lastName: string } {
  const { firstName, middleName, lastName } = splitVietnameseName(fullName);
  return { firstName, lastName: [lastName, middleName].filter(Boolean).join(' ') };
}

/** Real Provider returns DoctorDto; MSW fixtures return the FE Doctor shape. Accept both. */
function mapDoctorResponse(raw: unknown): Doctor {
  const rec = (raw ?? {}) as RawRecord;
  if ('fullName' in rec) return raw as Doctor;
  return toDoctor(raw as DoctorDto);
}

function normalizeList<T>(res: unknown, mapItem: (raw: RawRecord) => T): PaginatedResponse<T> {
  const envelope = (res ?? {}) as RawRecord;
  const rawData = envelope.data;
  const rawItems: unknown[] = Array.isArray(rawData)
    ? rawData
    : Array.isArray((rawData as { items?: unknown })?.items)
      ? ((rawData as { items: unknown[] }).items)
      : Array.isArray(envelope.items)
        ? (envelope.items as unknown[])
        : [];
  const pageObj = (!Array.isArray(rawData) && rawData && typeof rawData === 'object'
    ? (rawData as RawRecord)
    : {}) as { page?: number; pageSize?: number; total?: number };
  const meta = (envelope.meta ?? {}) as { page?: number; size?: number; totalElements?: number };
  const flat = envelope as unknown as PaginatedResponse<unknown>;
  return {
    items: rawItems.map((item) => mapItem(item as RawRecord)),
    page: meta.page ?? pageObj.page ?? flat.page ?? 0,
    pageSize: meta.size ?? pageObj.pageSize ?? flat.pageSize ?? rawItems.length,
    total: meta.totalElements ?? pageObj.total ?? flat.total ?? rawItems.length,
  };
}

function mapAssignment(raw: RawRecord): DoctorAssignment {
  return {
    id: String(raw.id ?? raw.doctorAssignmentId ?? ''),
    doctorId: String(raw.doctorId ?? ''),
    branchId: String(raw.branchId ?? ''),
    roomId: String(raw.roomId ?? ''),
    specialtyId: String(raw.specialtyId ?? ''),
    shiftLabel: typeof raw.shiftLabel === 'string' ? raw.shiftLabel : undefined,
    status: raw.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
  };
}

function mapServicePrice(raw: RawRecord): ServicePrice {
  return {
    id: String(raw.id ?? raw.servicePriceId ?? ''),
    medicalServiceId: String(raw.medicalServiceId ?? ''),
    version: typeof raw.version === 'number' ? raw.version : 1,
    priceVnd: Number(raw.priceVnd ?? raw.amount ?? 0),
    effectiveFrom: String(raw.effectiveFrom ?? ''),
    effectiveTo: typeof raw.effectiveTo === 'string' ? raw.effectiveTo : null,
    status: raw.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
  };
}

function mapMedicalServiceResponse(raw: unknown): MedicalService {
  const rec = (raw ?? {}) as RawRecord;
  if ('serviceCode' in rec) return toMedicalService(raw as MedicalServiceDto);
  return raw as MedicalService;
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
  async createDoctor(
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
    const { firstName, lastName } = splitDoctorName(body.fullName);
    const res = await apiClient.post<DataEnvelope<RawRecord>>('/api/v1/provider/doctors', {
      ...(body.userId ? { userId: body.userId } : {}),
      doctorCode: `DR-${generateUuid().slice(0, 8).toUpperCase()}`,
      displayName: body.fullName,
      firstName,
      lastName,
      ...(body.title ? { academicTitle: body.title } : {}),
      ...(body.bio ? { biography: body.bio } : {}),
      ...(body.status ? { workStatus: body.status } : {}),
    }, {
      idempotencyKey,
    });
    return { ...res, data: mapDoctorResponse(res.data) };
  },
  async updateDoctor(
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
    const wire: Record<string, unknown> = {};
    if (body.userId !== undefined) wire.userId = body.userId;
    if (body.fullName !== undefined) {
      const { firstName, lastName } = splitDoctorName(body.fullName);
      wire.displayName = body.fullName;
      wire.firstName = firstName;
      wire.lastName = lastName;
    }
    if (body.title !== undefined) wire.academicTitle = body.title;
    if (body.bio !== undefined) wire.biography = body.bio;
    if (body.status !== undefined) wire.workStatus = body.status;
    const res = await apiClient.patch<DataEnvelope<RawRecord>>(
      `/api/v1/provider/doctors/${encodeURIComponent(doctorId)}`,
      wire,
    );
    return { ...res, data: mapDoctorResponse(res.data) };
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
  async listDoctorAssignments(params?: {
    doctorId?: string;
    branchId?: string;
  }): Promise<PaginatedResponse<DoctorAssignment>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/provider/doctor-assignments${toQuery({
        doctorId: params?.doctorId,
        branchId: params?.branchId,
        size: 100,
      })}`,
    );
    return normalizeList(res, mapAssignment);
  },
  async createDoctorAssignment(
    body: {
      doctorId: string;
      branchId: string;
      roomId: string;
      specialtyId: string;
      shiftLabel?: string;
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<DoctorAssignment>> {
    const res = await apiClient.post<DataEnvelope<RawRecord>>(
      '/api/v1/provider/doctor-assignments',
      {
        doctorId: body.doctorId,
        branchId: body.branchId,
        roomId: body.roomId,
        specialtyId: body.specialtyId,
      },
      { idempotencyKey },
    );
    return { ...res, data: mapAssignment(res.data ?? {}) };
  },
  async updateDoctorAssignment(
    doctorAssignmentId: string,
    body: Partial<{
      branchId: string;
      roomId: string;
      specialtyId: string;
      shiftLabel: string;
      status: 'ACTIVE' | 'INACTIVE';
    }>,
  ): Promise<DataEnvelope<DoctorAssignment>> {
    const wire: Record<string, unknown> = {};
    if (body.branchId !== undefined) wire.branchId = body.branchId;
    if (body.roomId !== undefined) wire.roomId = body.roomId;
    if (body.specialtyId !== undefined) wire.specialtyId = body.specialtyId;
    const res = await apiClient.patch<DataEnvelope<RawRecord>>(
      `/api/v1/provider/doctor-assignments/${encodeURIComponent(doctorAssignmentId)}`,
      wire,
    );
    return { ...res, data: mapAssignment(res.data ?? {}) };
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
  async createMedicalService(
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
    const res = await apiClient.post<DataEnvelope<RawRecord>>('/api/v1/provider/medical-services', {
      serviceCode: body.code,
      serviceName: body.name,
      specialtyId: body.specialtyId,
      serviceType: 'CONSULTATION',
      defaultDurationMinutes: body.durationMinutes,
      description: body.description,
      status: body.status,
    }, {
      idempotencyKey,
    });
    return { ...res, data: mapMedicalServiceResponse(res.data) };
  },
  async updateMedicalService(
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
    const wire: Record<string, unknown> = {};
    if (body.code !== undefined) wire.serviceCode = body.code;
    if (body.name !== undefined) wire.serviceName = body.name;
    if (body.specialtyId !== undefined) wire.specialtyId = body.specialtyId;
    if (body.durationMinutes !== undefined) wire.defaultDurationMinutes = body.durationMinutes;
    if (body.description !== undefined) wire.description = body.description;
    if (body.status !== undefined) wire.status = body.status;
    const res = await apiClient.patch<DataEnvelope<RawRecord>>(
      `/api/v1/provider/medical-services/${encodeURIComponent(medicalServiceId)}`,
      wire,
    );
    return { ...res, data: mapMedicalServiceResponse(res.data) };
  },

  // 28-30: Service Prices (immutable snapshot versions)
  async listServicePrices(params?: {
    medicalServiceId?: string;
  }): Promise<PaginatedResponse<ServicePrice>> {
    const res = await apiClient.get<unknown>(
      `/api/v1/provider/service-prices${toQuery({
        medicalServiceId: params?.medicalServiceId,
        size: 100,
      })}`,
    );
    return normalizeList(res, mapServicePrice);
  },
  async createServicePrice(
    body: {
      medicalServiceId: string;
      priceVnd: number;
      effectiveFrom: string;
    },
    idempotencyKey = generateUuid(),
  ): Promise<DataEnvelope<ServicePrice>> {
    const res = await apiClient.post<DataEnvelope<RawRecord>>('/api/v1/provider/service-prices', {
      medicalServiceId: body.medicalServiceId,
      currency: 'VND',
      amount: body.priceVnd,
      effectiveFrom: body.effectiveFrom,
    }, {
      idempotencyKey,
    });
    return { ...res, data: mapServicePrice(res.data ?? {}) };
  },
  async updateServicePrice(
    servicePriceId: string,
    body: Partial<{ status: 'ACTIVE' | 'ARCHIVED'; effectiveTo: string }>,
  ): Promise<DataEnvelope<ServicePrice>> {
    const wire: Record<string, unknown> = {};
    if (body.effectiveTo !== undefined) wire.effectiveTo = body.effectiveTo;
    const res = await apiClient.patch<DataEnvelope<RawRecord>>(
      `/api/v1/provider/service-prices/${encodeURIComponent(servicePriceId)}`,
      wire,
    );
    return { ...res, data: mapServicePrice(res.data ?? {}) };
  },
};
