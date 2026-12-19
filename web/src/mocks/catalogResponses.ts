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

/**
 * Mock handlers emit OpenAPI `{ data, meta }` pages. Fixtures keep the UI view
 * models so the rest of the mock server can share them.
 */
export function paginateCatalog<T>(items: T[], url: URL) {
  const requestedPage = Number(url.searchParams.get('page') ?? '0');
  const requestedSize = Number(url.searchParams.get('size') ?? '20');
  const page = Number.isFinite(requestedPage) && requestedPage >= 0 ? requestedPage : 0;
  const size = Number.isFinite(requestedSize) && requestedSize > 0 ? requestedSize : 20;
  const start = page * size;

  return {
    data: items.slice(start, start + size),
    meta: {
      page,
      size,
      totalElements: items.length,
      totalPages: items.length > 0 ? Math.ceil(items.length / size) : 0,
    },
  };
}

export function toHospitalDto(hospital: Hospital): HospitalDto {
  return {
    hospitalId: hospital.id,
    hospitalCode: hospital.code,
    hospitalName: hospital.name,
    status: hospital.status,
    updatedAt: hospital.updatedAt ?? '2026-12-01T00:00:00.000Z',
  };
}

export function toBranchDto(branch: Branch): BranchDto {
  return {
    branchId: branch.id,
    hospitalId: branch.hospitalId,
    branchCode: branch.code,
    branchName: branch.name,
    addressLine: branch.address,
    country: 'VN',
    openingHours: {},
    phone: branch.phone,
    status: branch.status,
    updatedAt: branch.updatedAt ?? '2026-12-01T00:00:00.000Z',
  };
}

export function toSpecialtyDto(specialty: Specialty): SpecialtyDto {
  return {
    specialtyId: specialty.id,
    specialtyCode: specialty.code,
    specialtyName: specialty.name,
    description: specialty.description,
    status: specialty.status,
    updatedAt: specialty.updatedAt ?? '2026-12-01T00:00:00.000Z',
  };
}

export function toDoctorDto(doctor: Doctor): DoctorDto {
  return {
    doctorId: doctor.id,
    userId: doctor.userId ?? undefined,
    doctorCode: doctor.id,
    firstName: doctor.fullName,
    lastName: '',
    displayName: doctor.fullName,
    academicTitle: doctor.title,
    qualification: doctor.title,
    biography: doctor.bio,
    workStatus: doctor.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
  };
}

export function toDoctorSpecialtyDto(link: DoctorSpecialty): DoctorSpecialtyDto {
  return {
    doctorId: link.doctorId,
    specialtyId: link.specialtyId,
    isPrimary: link.isPrimary,
  };
}

export function toMedicalServiceDto(service: MedicalService): MedicalServiceDto {
  return {
    medicalServiceId: service.id,
    serviceCode: service.code,
    specialtyId: service.specialtyId,
    serviceName: service.name,
    serviceType: 'CONSULTATION',
    description: service.description,
    defaultDurationMinutes: service.durationMinutes,
    status: service.status,
  };
}

export function toRoomDto(room: Room): RoomDto {
  return {
    roomId: room.roomId,
    branchId: room.branchId,
    roomCode: room.roomCode,
    roomName: room.roomName,
    floorLabel: room.floorLabel,
    roomType: room.roomType,
    status: room.status,
    updatedAt: room.updatedAt ?? '2026-12-01T00:00:00.000Z',
  };
}
