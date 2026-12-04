import type { DoctorOperationalStatus, QueueTicket, Room } from '@/api/types';

/** Cơ sở dùng cho board hàng đợi trong mock (Cơ sở 1). */
export const QUEUE_BOARD_BRANCH_ID = '20000000-0000-4000-8000-000000000001';
const OTHER_BRANCH_ID = '20000000-0000-4000-8000-000000000002';

export const QUEUE_BOARD_DOCTOR_AN_ID = '40000000-0000-4000-8000-000000000001';
export const QUEUE_BOARD_DOCTOR_HA_ID = '40000000-0000-4000-8000-000000000002';

export const QUEUE_BOARD_TICKET_A012_ID = '80000000-0000-4000-8000-000000000012';
export const QUEUE_BOARD_TICKET_A010_ID = '80000000-0000-4000-8000-000000000010';
export const QUEUE_BOARD_TICKET_A008_ID = '80000000-0000-4000-8000-000000000008';
export const QUEUE_BOARD_TICKET_A006_ID = '80000000-0000-4000-8000-000000000006';

export const QUEUE_BOARD_ROOM_203_ID = '50000000-0000-4000-8000-000000000001';
export const QUEUE_BOARD_ROOM_205_ID = '50000000-0000-4000-8000-000000000002';

/** Bệnh nhân bổ sung cho board (branch 1). */
export const QUEUE_BOARD_PATIENT_IDS = {
  phamMinhTuan: '00000000-0000-4000-8000-000000000204',
  dangVanLong: '00000000-0000-4000-8000-000000000205',
} as const;

export const mockRooms: Room[] = [
  {
    roomId: QUEUE_BOARD_ROOM_203_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    roomCode: 'P.203',
    roomName: 'Phòng 203 - Nội tổng quát',
    floorLabel: 'Tầng 2',
    roomType: 'CONSULTATION',
    status: 'ACTIVE',
  },
  {
    roomId: QUEUE_BOARD_ROOM_205_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    roomCode: 'P.205',
    roomName: 'Phòng 205 - Tim mạch',
    floorLabel: 'Tầng 2',
    roomType: 'CONSULTATION',
    status: 'ACTIVE',
  },
  {
    roomId: '50000000-0000-4000-8000-000000000003',
    branchId: OTHER_BRANCH_ID,
    roomCode: 'P.301',
    roomName: 'Phòng 301 - Cơ sở 2',
    floorLabel: 'Tầng 3',
    roomType: 'CONSULTATION',
    status: 'ACTIVE',
  },
];

export const mockDoctorStatuses: Record<string, DoctorOperationalStatus> = {
  [QUEUE_BOARD_DOCTOR_AN_ID]: {
    doctorId: QUEUE_BOARD_DOCTOR_AN_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    roomId: QUEUE_BOARD_ROOM_203_ID,
    state: 'AVAILABLE',
    currentQueueTicketId: null,
    note: null,
    updatedByUserId: '00000000-0000-4000-8000-000000000102',
    updatedAt: new Date().toISOString(),
  },
  [QUEUE_BOARD_DOCTOR_HA_ID]: {
    doctorId: QUEUE_BOARD_DOCTOR_HA_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    roomId: QUEUE_BOARD_ROOM_205_ID,
    state: 'BUSY',
    currentQueueTicketId: '80000000-0000-4000-8000-000000000014',
    note: 'Đang khám bệnh nhân trước',
    updatedByUserId: '00000000-0000-4000-8000-000000000112',
    updatedAt: new Date().toISOString(),
  },
};

const DOCTOR_STATUS_SEED: Record<string, DoctorOperationalStatus> = {
  [QUEUE_BOARD_DOCTOR_AN_ID]: { ...mockDoctorStatuses[QUEUE_BOARD_DOCTOR_AN_ID]! },
  [QUEUE_BOARD_DOCTOR_HA_ID]: { ...mockDoctorStatuses[QUEUE_BOARD_DOCTOR_HA_ID]! },
};

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** Snapshot ticket của board (nguồn: Scheduling & Queue Service). */
const QUEUE_BOARD_SEED: QueueTicket[] = [
  {
    queueTicketId: '80000000-0000-4000-8000-000000000012',
    appointmentId: '70000000-0000-4000-8000-000000000012',
    patientId: '00000000-0000-4000-8000-000000000202',
    doctorId: QUEUE_BOARD_DOCTOR_AN_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    source: 'APPOINTMENT',
    ticketCode: 'A012',
    ticketNumber: 12,
    priorityScore: 300,
    roomId: null,
    status: 'WAITING',
    position: 1,
    estimatedWaitMinutes: 5,
    checkedInAt: minutesAgo(10),
  },
  {
    queueTicketId: '80000000-0000-4000-8000-000000000014',
    appointmentId: '70000000-0000-4000-8000-000000000014',
    patientId: '00000000-0000-4000-8000-000000000201',
    doctorId: QUEUE_BOARD_DOCTOR_HA_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    source: 'APPOINTMENT',
    ticketCode: 'A014',
    ticketNumber: 14,
    priorityScore: 200,
    roomId: QUEUE_BOARD_ROOM_205_ID,
    status: 'WAITING',
    position: 3,
    estimatedWaitMinutes: 15,
    checkedInAt: minutesAgo(5),
  },
  {
    queueTicketId: '80000000-0000-4000-8000-000000000015',
    appointmentId: '70000000-0000-4000-8000-000000000015',
    patientId: '00000000-0000-4000-8000-000000000203',
    doctorId: QUEUE_BOARD_DOCTOR_HA_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    source: 'APPOINTMENT',
    ticketCode: 'A015',
    ticketNumber: 15,
    priorityScore: 200,
    roomId: QUEUE_BOARD_ROOM_205_ID,
    status: 'LATE',
    position: 2,
    estimatedWaitMinutes: 10,
    checkedInAt: minutesAgo(8),
  },
  {
    queueTicketId: '80000000-0000-4000-8000-000000000010',
    appointmentId: '70000000-0000-4000-8000-000000000010',
    patientId: QUEUE_BOARD_PATIENT_IDS.phamMinhTuan,
    doctorId: QUEUE_BOARD_DOCTOR_AN_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    source: 'APPOINTMENT',
    ticketCode: 'A010',
    ticketNumber: 10,
    priorityScore: 300,
    roomId: QUEUE_BOARD_ROOM_203_ID,
    status: 'CALLED',
    position: null,
    estimatedWaitMinutes: null,
    checkedInAt: minutesAgo(12),
  },
  {
    queueTicketId: '80000000-0000-4000-8000-000000000008',
    appointmentId: '70000000-0000-4000-8000-000000000008',
    patientId: QUEUE_BOARD_PATIENT_IDS.dangVanLong,
    doctorId: QUEUE_BOARD_DOCTOR_AN_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    source: 'WALK_IN',
    ticketCode: 'A008',
    ticketNumber: 8,
    priorityScore: 300,
    roomId: QUEUE_BOARD_ROOM_203_ID,
    status: 'IN_PROGRESS',
    position: null,
    estimatedWaitMinutes: null,
    checkedInAt: minutesAgo(20),
  },
  {
    queueTicketId: '80000000-0000-4000-8000-000000000006',
    appointmentId: '70000000-0000-4000-8000-000000000006',
    patientId: '00000000-0000-4000-8000-000000000201',
    doctorId: QUEUE_BOARD_DOCTOR_AN_ID,
    branchId: QUEUE_BOARD_BRANCH_ID,
    source: 'APPOINTMENT',
    ticketCode: 'A006',
    ticketNumber: 6,
    priorityScore: 300,
    roomId: QUEUE_BOARD_ROOM_203_ID,
    status: 'COMPLETED',
    position: null,
    estimatedWaitMinutes: null,
    checkedInAt: minutesAgo(30),
  },
  {
    queueTicketId: '80000000-0000-4000-8000-000000000099',
    appointmentId: '70000000-0000-4000-8000-000000000099',
    patientId: '00000000-0000-4000-8000-000000000299',
    doctorId: '40000000-0000-4000-8000-000000000003',
    branchId: OTHER_BRANCH_ID,
    source: 'APPOINTMENT',
    ticketCode: 'B099',
    ticketNumber: 99,
    priorityScore: 300,
    roomId: '50000000-0000-4000-8000-000000000003',
    status: 'WAITING',
    position: 1,
    estimatedWaitMinutes: 5,
    checkedInAt: minutesAgo(10),
  },
];

export const mockQueueBoardTickets: QueueTicket[] = QUEUE_BOARD_SEED.map((ticket) => ({
  ...ticket,
}));

/** Trả fixture board về trạng thái seed (dùng giữa các test). */
export function resetQueueBoardFixtures(): void {
  mockQueueBoardTickets.splice(
    0,
    mockQueueBoardTickets.length,
    ...QUEUE_BOARD_SEED.map((ticket) => ({ ...ticket })),
  );
}

/** Trả trạng thái vận hành bác sĩ về seed (dùng giữa các test). */
export function resetDoctorStatusFixture(): void {
  for (const key of Object.keys(mockDoctorStatuses)) delete mockDoctorStatuses[key];
  Object.assign(
    mockDoctorStatuses,
    Object.fromEntries(
      Object.entries(DOCTOR_STATUS_SEED).map(([id, status]) => [id, { ...status }]),
    ),
  );
}
