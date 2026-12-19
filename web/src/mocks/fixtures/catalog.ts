import type {
  Branch,
  Doctor,
  DoctorAssignment,
  DoctorSchedule,
  DoctorSpecialty,
  Hospital,
  MedicalService,
  ProviderAvailabilitySlot,
  ServicePrice,
  Specialty,
} from '@/api/types';

export const mockHospitals: Hospital[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    code: 'MEDIBOOK-MAIN',
    name: 'Hệ thống Phòng khám Đa khoa MediBook',
    status: 'ACTIVE',
  },
];

export const mockBranches: Branch[] = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    hospitalId: '10000000-0000-4000-8000-000000000001',
    code: 'CS1-HCM',
    name: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    address: '120 Nguyễn Đình Chiểu, Quận 1, TP. HCM',
    district: 'Quận 1',
    province: 'TP. Hồ Chí Minh',
    phone: '1900 6868',
    status: 'ACTIVE',
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    hospitalId: '10000000-0000-4000-8000-000000000001',
    code: 'CS2-HN',
    name: 'Cơ sở 2 — Cầu Giấy, Hà Nội',
    address: '88 Trần Thái Tông, Cầu Giấy, Hà Nội',
    district: 'Cầu Giấy',
    province: 'Hà Nội',
    phone: '1900 6868',
    status: 'ACTIVE',
  },
];

export const mockSpecialties: Specialty[] = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    code: 'NOI_TQ',
    name: 'Nội tổng quát',
    description: 'Khám sàng lọc, tư vấn sức khỏe tổng quát và bệnh lý nội khoa.',
    status: 'ACTIVE',
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    code: 'TIM_MACH',
    name: 'Tim mạch',
    description: 'Chẩn đoán và theo dõi tăng huyết áp, rối loạn nhịp tim.',
    status: 'ACTIVE',
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    code: 'NHI_KHOA',
    name: 'Nhi khoa',
    description: 'Khám và chăm sóc sức khỏe trẻ em.',
    status: 'ACTIVE',
  },
  {
    id: '30000000-0000-4000-8000-000000000004',
    code: 'DA_LIEU',
    name: 'Da liễu',
    description: 'Tầm soát và điều trị các bệnh lý da liễu.',
    status: 'ACTIVE',
  },
];

export const mockDoctors: Doctor[] = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    userId: 'USR-00428',
    fullName: 'BS. CKII Nguyễn Minh An',
    title: 'Bác sĩ Chuyên khoa II',
    bio: 'Hơn 15 năm kinh nghiệm khám và điều trị bệnh lý nội khoa mạn tính.',
    experienceYears: 15,
    specialtyIds: ['30000000-0000-4000-8000-000000000001'],
    branchIds: ['20000000-0000-4000-8000-000000000001'],
    operationalStatus: 'AVAILABLE',
    status: 'ACTIVE',
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    fullName: 'ThS. BS Trần Thu Hà',
    title: 'Thạc sĩ Bác sĩ',
    bio: 'Chuyên sâu về tăng huyết áp, suy tim và phục hồi chức năng tim mạch.',
    experienceYears: 11,
    specialtyIds: ['30000000-0000-4000-8000-000000000002'],
    branchIds: ['20000000-0000-4000-8000-000000000001'],
    operationalStatus: 'AVAILABLE',
    status: 'ACTIVE',
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    fullName: 'BS. Lê Quốc Bảo',
    title: 'Bác sĩ Chuyên khoa I',
    bio: 'Tư vấn dinh dưỡng, tiêm chủng và khám hô hấp nhi.',
    experienceYears: 9,
    specialtyIds: ['30000000-0000-4000-8000-000000000003'],
    branchIds: ['20000000-0000-4000-8000-000000000002'],
    operationalStatus: 'BUSY',
    status: 'ACTIVE',
  },
  {
    id: '40000000-0000-4000-8000-000000000004',
    fullName: 'BS. Phạm Gia Huy',
    title: 'Bác sĩ Chuyên khoa I',
    bio: 'Điều trị viêm da cơ địa, dị ứng và thẩm mỹ da liễu.',
    experienceYears: 8,
    specialtyIds: ['30000000-0000-4000-8000-000000000004'],
    branchIds: ['20000000-0000-4000-8000-000000000002'],
    operationalStatus: 'AVAILABLE',
    status: 'ACTIVE',
  },
  {
    id: '40000000-0000-4000-8000-000000000099',
    fullName: 'BS. Ngừng Hoạt Động (Internal)',
    title: 'Bác sĩ',
    specialtyIds: ['30000000-0000-4000-8000-000000000001'],
    branchIds: ['20000000-0000-4000-8000-000000000001'],
    operationalStatus: 'OFF_DUTY',
    status: 'INACTIVE',
  },
];

export const mockMedicalServices: MedicalService[] = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    code: 'KHAM_NOI',
    name: 'Khám Nội tổng quát',
    specialtyId: '30000000-0000-4000-8000-000000000001',
    durationMinutes: 20,
    priceVnd: 250000,
    description: 'Khám lâm sàng, đo sinh hiệu và tư vấn phác đồ.',
    status: 'ACTIVE',
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    code: 'KHAM_TIM',
    name: 'Khám chuyên khoa Tim mạch',
    specialtyId: '30000000-0000-4000-8000-000000000002',
    durationMinutes: 30,
    priceVnd: 350000,
    description: 'Khám tim mạch kèm đọc điện tâm đồ cơ bản.',
    status: 'ACTIVE',
  },
  {
    id: '50000000-0000-4000-8000-000000000003',
    code: 'KHAM_NHI',
    name: 'Khám Nhi tổng quát',
    specialtyId: '30000000-0000-4000-8000-000000000003',
    durationMinutes: 25,
    priceVnd: 280000,
    description: 'Đánh giá tăng trưởng và sàng lọc bệnh lý nhi khoa.',
    status: 'ACTIVE',
  },
  {
    id: '50000000-0000-4000-8000-000000000004',
    code: 'KHAM_DA',
    name: 'Khám Da liễu',
    specialtyId: '30000000-0000-4000-8000-000000000004',
    durationMinutes: 20,
    priceVnd: 300000,
    description: 'Khám và tư vấn điều trị bệnh lý da liễu.',
    status: 'ACTIVE',
  },
];

function addDaysIso(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

export const mockProviderAvailability: ProviderAvailabilitySlot[] = [
  {
    id: '60000000-0000-4000-8000-000000000001',
    doctorId: '40000000-0000-4000-8000-000000000001',
    branchId: '20000000-0000-4000-8000-000000000001',
    roomName: 'Phòng 101 - Tầng 1',
    date: addDaysIso(0),
    startTime: '08:00',
    endTime: '11:30',
    availableSlots: 4,
    totalSlots: 10,
    status: 'OPEN',
  },
  {
    id: '60000000-0000-4000-8000-000000000002',
    doctorId: '40000000-0000-4000-8000-000000000001',
    branchId: '20000000-0000-4000-8000-000000000001',
    roomName: 'Phòng 101 - Tầng 1',
    date: addDaysIso(1),
    startTime: '13:30',
    endTime: '17:00',
    availableSlots: 8,
    totalSlots: 10,
    status: 'OPEN',
  },
  {
    id: '60000000-0000-4000-8000-000000000003',
    doctorId: '40000000-0000-4000-8000-000000000002',
    branchId: '20000000-0000-4000-8000-000000000001',
    roomName: 'Phòng 202 - Tim mạch',
    date: addDaysIso(0),
    startTime: '08:30',
    endTime: '12:00',
    availableSlots: 2,
    totalSlots: 8,
    status: 'OPEN',
  },
  {
    id: '60000000-0000-4000-8000-000000000004',
    doctorId: '40000000-0000-4000-8000-000000000003',
    branchId: '20000000-0000-4000-8000-000000000002',
    roomName: 'Phòng 305 - Nhi khoa',
    date: addDaysIso(2),
    startTime: '08:00',
    endTime: '11:30',
    availableSlots: 6,
    totalSlots: 10,
    status: 'OPEN',
  },
];

export const mockDoctorSpecialties: DoctorSpecialty[] = [
  {
    doctorId: '40000000-0000-4000-8000-000000000001',
    specialtyId: '30000000-0000-4000-8000-000000000001',
    isPrimary: true,
  },
  {
    doctorId: '40000000-0000-4000-8000-000000000001',
    specialtyId: '30000000-0000-4000-8000-000000000002',
    isPrimary: false,
  },
  {
    doctorId: '40000000-0000-4000-8000-000000000002',
    specialtyId: '30000000-0000-4000-8000-000000000002',
    isPrimary: true,
  },
  {
    doctorId: '40000000-0000-4000-8000-000000000003',
    specialtyId: '30000000-0000-4000-8000-000000000003',
    isPrimary: true,
  },
  {
    doctorId: '40000000-0000-4000-8000-000000000004',
    specialtyId: '30000000-0000-4000-8000-000000000004',
    isPrimary: true,
  },
];

/** 08:00 ICT = 01:00Z, 11:30 ICT = 04:30Z, 13:30 ICT = 06:30Z, 17:00 ICT = 10:00Z. */
function isoUtcFromIctClock(dateIso: string, hours: number, minutes: number): string {
  const [year = 0, month = 1, day = 1] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hours - 7, minutes)).toISOString();
}

/** Lịch PUBLISHED cho 5 ngày làm việc kế tiếp: sáng 08:00–11:30, chiều 13:30–17:00 (giờ phòng khám). */
export function buildMockDoctorSchedules(doctorId: string): DoctorSchedule[] {
  const doctor = mockDoctors.find((item) => item.id === doctorId);
  if (!doctor) return [];

  const branchId = doctor.branchIds[0] ?? '20000000-0000-4000-8000-000000000001';
  const specialtyId = doctor.specialtyIds[0];
  const schedules: DoctorSchedule[] = [];
  let workingDays = 0;
  let offset = 0;

  while (workingDays < 5 && offset < 14) {
    const date = addDaysIso(offset);
    offset += 1;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    workingDays += 1;

    schedules.push(
      {
        scheduleId: `schedule-${doctorId}-${date}-am`,
        doctorId,
        specialtyId,
        branchId,
        startsAt: isoUtcFromIctClock(date, 8, 0),
        endsAt: isoUtcFromIctClock(date, 11, 30),
        status: 'PUBLISHED',
        publishedAt: isoUtcFromIctClock(date, 7, 0),
      },
      {
        scheduleId: `schedule-${doctorId}-${date}-pm`,
        doctorId,
        specialtyId,
        branchId,
        startsAt: isoUtcFromIctClock(date, 13, 30),
        endsAt: isoUtcFromIctClock(date, 17, 0),
        status: 'PUBLISHED',
        publishedAt: isoUtcFromIctClock(date, 7, 0),
      },
    );
  }

  return schedules;
}

export const mockDoctorAssignments: DoctorAssignment[] = [
  {
    id: '70000000-0000-4000-8000-000000000001',
    doctorId: '40000000-0000-4000-8000-000000000001',
    branchId: '20000000-0000-4000-8000-000000000001',
    roomId: 'room-101',
    specialtyId: '30000000-0000-4000-8000-000000000001',
    shiftLabel: 'Ca sáng (08:00 - 12:00) & Ca chiều',
    status: 'ACTIVE',
  },
  {
    id: '70000000-0000-4000-8000-000000000002',
    doctorId: '40000000-0000-4000-8000-000000000002',
    branchId: '20000000-0000-4000-8000-000000000001',
    roomId: 'room-102',
    specialtyId: '30000000-0000-4000-8000-000000000002',
    shiftLabel: 'Ca sáng (08:00 - 11:30)',
    status: 'ACTIVE',
  },
];

export const mockServicePrices: ServicePrice[] = [
  {
    id: '80000000-0000-4000-8000-000000000001',
    medicalServiceId: '50000000-0000-4000-8000-000000000001',
    version: 1,
    priceVnd: 250000,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: '80000000-0000-4000-8000-000000000002',
    medicalServiceId: '50000000-0000-4000-8000-000000000002',
    version: 1,
    priceVnd: 350000,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00Z',
  },
];