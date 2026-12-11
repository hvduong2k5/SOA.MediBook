import type { DoctorLeave, DoctorSchedule, Holiday, WorkShift } from '@/api/types';
import { addDaysIso, ictDateTimeUtc, ictDayEndUtc, ictDayStartUtc, ictToday } from '@/lib/clinicTime';
import { mockDoctors } from '@/mocks/fixtures/catalog';

export const PROVIDER_SCHEDULE_BRANCH_ID = '20000000-0000-4000-8000-000000000001';
export const PROVIDER_SCHEDULE_OTHER_BRANCH_ID = '20000000-0000-4000-8000-000000000002';
export const PROVIDER_SCHEDULE_DOCTOR_AN_ID = '40000000-0000-4000-8000-000000000001';
export const PROVIDER_SCHEDULE_DOCTOR_HA_ID = '40000000-0000-4000-8000-000000000002';
export const PROVIDER_SCHEDULE_SPECIALTY_ID = '30000000-0000-4000-8000-000000000001';
export const PROVIDER_SCHEDULE_ROOM_ID = '50000000-0000-4000-8000-000000000001';
export const PROVIDER_SCHEDULE_PENDING_LEAVE_ID = '90000000-0000-4000-8000-000000000001';
export const PROVIDER_SCHEDULE_APPROVED_LEAVE_ID = '90000000-0000-4000-8000-000000000002';
export const PROVIDER_SCHEDULE_REJECTED_LEAVE_ID = '90000000-0000-4000-8000-000000000003';

export const PROVIDER_SCHEDULE_SHIFT_AM_ID = 'b1000000-0000-4000-8000-000000000001';
export const PROVIDER_SCHEDULE_SHIFT_PM_ID = 'b1000000-0000-4000-8000-000000000002';
export const PROVIDER_SCHEDULE_SHIFT_EVENING_ID = 'b1000000-0000-4000-8000-000000000003';

let schedules: DoctorSchedule[] = [];
let leaves: DoctorLeave[] = [];
let seeded = false;

function uuidAt(prefix: string, index: number): string {
  return `${prefix}-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function roomIdForBranch(branchId: string): string {
  return branchId === PROVIDER_SCHEDULE_BRANCH_ID
    ? PROVIDER_SCHEDULE_ROOM_ID
    : '50000000-0000-4000-8000-000000000003';
}

const workShifts: WorkShift[] = [
  {
    shiftId: PROVIDER_SCHEDULE_SHIFT_AM_ID,
    branchId: PROVIDER_SCHEDULE_BRANCH_ID,
    shiftCode: 'SHIFT_AM',
    shiftName: 'Ca sáng',
    startsAtTime: '08:00:00',
    endsAtTime: '12:00:00',
    status: 'ACTIVE',
  },
  {
    shiftId: PROVIDER_SCHEDULE_SHIFT_PM_ID,
    branchId: PROVIDER_SCHEDULE_BRANCH_ID,
    shiftCode: 'SHIFT_PM',
    shiftName: 'Ca chiều',
    startsAtTime: '13:30:00',
    endsAtTime: '17:30:00',
    status: 'ACTIVE',
  },
  {
    shiftId: PROVIDER_SCHEDULE_SHIFT_EVENING_ID,
    branchId: PROVIDER_SCHEDULE_BRANCH_ID,
    shiftCode: 'SHIFT_EVENING',
    shiftName: 'Ca tối',
    startsAtTime: '17:30:00',
    endsAtTime: '20:30:00',
    status: 'ACTIVE',
  },
  {
    shiftId: 'b1000000-0000-4000-8000-000000000004',
    branchId: PROVIDER_SCHEDULE_OTHER_BRANCH_ID,
    shiftCode: 'SHIFT_AM',
    shiftName: 'Ca sáng',
    startsAtTime: '08:00:00',
    endsAtTime: '12:00:00',
    status: 'ACTIVE',
  },
  {
    shiftId: 'b1000000-0000-4000-8000-000000000005',
    branchId: PROVIDER_SCHEDULE_OTHER_BRANCH_ID,
    shiftCode: 'SHIFT_PM',
    shiftName: 'Ca chiều',
    startsAtTime: '13:30:00',
    endsAtTime: '17:30:00',
    status: 'ACTIVE',
  },
  {
    shiftId: 'b1000000-0000-4000-8000-000000000006',
    branchId: PROVIDER_SCHEDULE_OTHER_BRANCH_ID,
    shiftCode: 'SHIFT_EVENING',
    shiftName: 'Ca tối',
    startsAtTime: '17:30:00',
    endsAtTime: '20:30:00',
    status: 'ACTIVE',
  },
];

function ensureSeeded() {
  if (seeded) return;
  seeded = true;

  const today = ictToday();
  const rangeStart = addDaysIso(today, -7);
  const rangeEnd = addDaysIso(today, 21);
  let index = 1;

  for (const doctor of mockDoctors) {
    if (doctor.status !== 'ACTIVE') continue;
    const branchId = doctor.branchIds[0];
    if (!branchId) continue;
    if (branchId !== PROVIDER_SCHEDULE_BRANCH_ID && branchId !== PROVIDER_SCHEDULE_OTHER_BRANCH_ID) {
      continue;
    }
    const specialtyId = doctor.specialtyIds[0];
    if (!specialtyId) continue;

    for (let day = rangeStart; day <= rangeEnd; day = addDaysIso(day, 1)) {
      const dayOfWeek = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (dayOfWeek === 0 || dayOfWeek === 6) continue;

      schedules.push(
        {
          scheduleId: uuidAt('a1000000', index++),
          doctorId: doctor.id,
          branchId,
          specialtyId,
          roomId: roomIdForBranch(branchId),
          shiftId: PROVIDER_SCHEDULE_SHIFT_AM_ID,
          startsAt: ictDateTimeUtc(day, '08:00'),
          endsAt: ictDateTimeUtc(day, '12:00'),
          status: 'PUBLISHED',
          publishedAt: ictDateTimeUtc(day, '07:00'),
        },
        {
          scheduleId: uuidAt('a2000000', index++),
          doctorId: doctor.id,
          branchId,
          specialtyId,
          roomId: roomIdForBranch(branchId),
          shiftId: PROVIDER_SCHEDULE_SHIFT_PM_ID,
          startsAt: ictDateTimeUtc(day, '13:30'),
          endsAt: ictDateTimeUtc(day, '17:30'),
          status: 'PUBLISHED',
          publishedAt: ictDateTimeUtc(day, '07:00'),
        },
      );
    }

    if (doctor.id === PROVIDER_SCHEDULE_DOCTOR_AN_ID) {
      schedules.push({
        scheduleId: uuidAt('a3000000', 1),
        doctorId: doctor.id,
        branchId,
        specialtyId,
        roomId: roomIdForBranch(branchId),
        shiftId: PROVIDER_SCHEDULE_SHIFT_EVENING_ID,
        startsAt: ictDateTimeUtc(today, '17:30'),
        endsAt: ictDateTimeUtc(today, '20:30'),
        status: 'DRAFT',
      });
      schedules.push({
        scheduleId: uuidAt('a4000000', 1),
        doctorId: doctor.id,
        branchId,
        specialtyId,
        roomId: roomIdForBranch(branchId),
        shiftId: PROVIDER_SCHEDULE_SHIFT_EVENING_ID,
        startsAt: ictDateTimeUtc(addDaysIso(today, -1), '17:30'),
        endsAt: ictDateTimeUtc(addDaysIso(today, -1), '20:30'),
        status: 'CANCELLED',
      });
    }
  }

  leaves = [
    {
      leaveId: PROVIDER_SCHEDULE_PENDING_LEAVE_ID,
      doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
      startsAt: ictDayStartUtc(today),
      endsAt: ictDayEndUtc(today),
      reason: 'Hội thảo chuyên môn',
      status: 'PENDING',
      requestedByUserId: '00000000-0000-4000-8000-000000000102',
    },
    {
      leaveId: PROVIDER_SCHEDULE_APPROVED_LEAVE_ID,
      doctorId: PROVIDER_SCHEDULE_DOCTOR_HA_ID,
      startsAt: ictDayStartUtc(today),
      endsAt: ictDayEndUtc(today),
      reason: 'Nghỉ phép thường niên',
      status: 'APPROVED',
      reviewedAt: ictDateTimeUtc(today, '07:30'),
      reviewedByUserId: '00000000-0000-4000-8000-000000000104',
    },
    {
      leaveId: PROVIDER_SCHEDULE_REJECTED_LEAVE_ID,
      doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
      startsAt: ictDayStartUtc(addDaysIso(today, -1)),
      endsAt: ictDayEndUtc(addDaysIso(today, -1)),
      reason: 'Việc gia đình',
      status: 'REJECTED',
      reviewedAt: ictDateTimeUtc(addDaysIso(today, -1), '09:00'),
      reviewedByUserId: '00000000-0000-4000-8000-000000000104',
    },
  ];
}

export function getMockSchedules(): DoctorSchedule[] {
  ensureSeeded();
  for (const schedule of schedules) schedule.scheduleVersion ??= 1;
  return schedules;
}

export function getMockLeaves(): DoctorLeave[] {
  ensureSeeded();
  return leaves;
}

export function getMockWorkShifts(): WorkShift[] {
  return workShifts;
}

const holidays: Holiday[] = [
  {
    holidayId: 'hol-2026-01-01',
    branchId: null,
    holidayDate: '2026-01-01',
    name: 'Tết Dương lịch',
    description: 'Nghỉ lễ toàn hệ thống — tự động block slot đặt lịch.',
    status: 'ACTIVE',
  },
  {
    holidayId: 'hol-2026-04-30',
    branchId: null,
    holidayDate: '2026-04-30',
    name: 'Ngày Giải phóng miền Nam',
    description: 'Nghỉ lễ toàn hệ thống.',
    status: 'ACTIVE',
  },
];

export function getMockHolidays(): Holiday[] {
  return holidays;
}

export function resetProviderScheduleFixtures(): void {
  schedules = [];
  leaves = [];
  seeded = false;
}

export function fixedSchedule(overrides?: Partial<DoctorSchedule>): DoctorSchedule {
  const defaultSchedule: DoctorSchedule = {
    scheduleVersion: 1,
    scheduleId: '00000000-0000-4000-8000-000000000001',
    doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
    branchId: PROVIDER_SCHEDULE_BRANCH_ID,
    specialtyId: PROVIDER_SCHEDULE_SPECIALTY_ID,
    roomId: PROVIDER_SCHEDULE_ROOM_ID,
    shiftId: PROVIDER_SCHEDULE_SHIFT_AM_ID,
    startsAt: ictDateTimeUtc(ictToday(), '08:00'),
    endsAt: ictDateTimeUtc(addDaysIso(ictToday(), 1), '00:00'),
    status: 'PUBLISHED',
  };
  return { ...defaultSchedule, ...overrides };
}
