import { normalizePage } from '@/api/pagination';
import type {
  Branch,
  BranchDto,
  Doctor,
  DoctorDto,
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
import type { PaginatedData, PaginatedResponse } from '@/types/common';

/** Map a contract `{ data, meta }` page into the UI page and project each DTO. */
export function mapCatalogPage<Dto, Ui>(
  res: PaginatedData<Dto>,
  mapper: (dto: Dto) => Ui,
): PaginatedResponse<Ui> {
  const page = normalizePage(res);
  return { ...page, items: page.items.map(mapper) };
}

export function toHospital(dto: HospitalDto): Hospital {
  return {
    id: dto.hospitalId ?? dto.hospitalCode,
    code: dto.hospitalCode,
    name: dto.hospitalName,
    status: dto.status,
    updatedAt: dto.updatedAt,
  };
}

export function toBranch(dto: BranchDto): Branch {
  const address = [dto.addressLine, dto.ward, dto.district, dto.province]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(', ');

  return {
    id: dto.branchId ?? dto.branchCode,
    hospitalId: dto.hospitalId,
    code: dto.branchCode,
    name: dto.branchName,
    address,
    addressLine: dto.addressLine,
    phone: dto.phone,
    status: dto.status,
    updatedAt: dto.updatedAt,
  };
}

export function toSpecialty(dto: SpecialtyDto): Specialty {
  return {
    id: dto.specialtyId ?? dto.specialtyCode,
    code: dto.specialtyCode,
    name: dto.specialtyName,
    description: dto.description,
    status: dto.status,
    updatedAt: dto.updatedAt,
  };
}

export function toDoctor(dto: DoctorDto): Doctor {
  const displayName =
    dto.displayName?.trim() ||
    [dto.lastName, dto.firstName]
      .map((part) => part?.trim())
      .filter((part): part is string => Boolean(part))
      .join(' ') ||
    dto.doctorCode;

  return {
    id: dto.doctorId ?? dto.doctorCode,
    userId: dto.userId ?? null,
    fullName: displayName,
    title: dto.academicTitle || dto.qualification,
    bio: dto.biography,
    // The contract `Doctors` DTO has no linkage arrays; callers resolve
    // specialties/branches through their own endpoints.
    specialtyIds: [],
    branchIds: [],
    status: dto.workStatus,
  };
}

export function toDoctorSpecialty(dto: DoctorSpecialtyDto): DoctorSpecialty {
  return {
    doctorId: dto.doctorId,
    specialtyId: dto.specialtyId,
    isPrimary: dto.isPrimary,
  };
}

export function toMedicalService(dto: MedicalServiceDto): MedicalService {
  return {
    id: dto.medicalServiceId ?? dto.serviceCode,
    code: dto.serviceCode,
    name: dto.serviceName,
    specialtyId: dto.specialtyId ?? '',
    durationMinutes: dto.defaultDurationMinutes ?? 0,
    description: dto.description,
    status: dto.status,
  };
}

export function toRoom(dto: RoomDto): Room {
  return {
    roomId: dto.roomId ?? dto.roomCode,
    branchId: dto.branchId,
    roomCode: dto.roomCode,
    roomName: dto.roomName,
    floorLabel: dto.floorLabel,
    roomType: dto.roomType,
    status: dto.status,
    updatedAt: dto.updatedAt,
  };
}
