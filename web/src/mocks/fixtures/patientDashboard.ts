import type {
  Appointment,
  AppointmentHistoryEntry,
  CheckIn,
  ClinicalAuditLog,
  DiagnosticFile,
  EmergencyContact,
  EncounterDiagnosis,
  EncounterFinding,
  EncounterNote,
  EncounterSymptom,
  FollowUpRecommendation,
  MedicalRecordVersion,
  NotificationDto,
  NotificationPreferences,
  PatientAddress,
  PatientContact,
  PatientProfile,
  Prescription,
  PrescriptionItem,
  PublishedEncounter,
  QueueTicket,
  TestCatalogItem,
  TestOrder,
  TestOrderItem,
  TestResult,
} from '@/api/types';

export const DEMO_PATIENT_ID = '00000000-0000-4000-8000-000000000201';
export const DEMO_PATIENT_USER_ID = '00000000-0000-4000-8000-000000000101';
export const OTHER_PATIENT_ID = '00000000-0000-4000-8000-000000000299';
export const OTHER_PATIENT_USER_ID = '00000000-0000-4000-8000-000000000199';

function localDateIso(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Giờ `HH:mm` cùng ngày, lệch `minutes` phút so với hiện tại.
 * Kẹp trong [00:00, 23:59] để fixture không bị rollover sang ngày khác khi test
 * chạy sát nửa đêm (scheduledDate luôn là TODAY).
 */
function localTimePlus(minutes: number): string {
  const now = new Date();
  const minutesSinceMidnight = now.getHours() * 60 + now.getMinutes();
  const clamped = Math.max(
    -minutesSinceMidnight,
    Math.min(minutes, 24 * 60 - 1 - minutesSinceMidnight),
  );
  const date = new Date(now.getTime() + clamped * 60_000);
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${hour}:${minute}`;
}

const TODAY = localDateIso();

export const mockPatientProfiles: PatientProfile[] = [
  {
    id: DEMO_PATIENT_ID,
    userId: DEMO_PATIENT_USER_ID,
    branchId: '20000000-0000-4000-8000-000000000001',
    patientCode: 'BN-2026-0001',
    fullName: 'Nguyễn Văn Demo',
    dateOfBirth: '1995-04-12',
    gender: 'MALE',
    phone: '0901234567',
    address: '120 Nguyễn Đình Chiểu, Quận 1, TP. HCM',
    status: 'ACTIVE',
  },
  {
    id: '00000000-0000-4000-8000-000000000202',
    userId: null,
    branchId: '20000000-0000-4000-8000-000000000001',
    patientCode: 'PAT-000104',
    fullName: 'Trần Văn Nam',
    dateOfBirth: '1989-08-18',
    gender: 'MALE',
    phone: '0912345023',
    address: '45 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
    status: 'ACTIVE',
  },
  {
    id: '00000000-0000-4000-8000-000000000203',
    userId: null,
    branchId: '20000000-0000-4000-8000-000000000001',
    patientCode: 'PAT-000092',
    fullName: 'Lê Thu Hà',
    dateOfBirth: '2000-01-05',
    gender: 'FEMALE',
    phone: '0987654045',
    address: '18 Lê Duẩn, Hải Châu, Đà Nẵng',
    status: 'ACTIVE',
  },
  {
    id: '00000000-0000-4000-8000-000000000204',
    userId: null,
    branchId: '20000000-0000-4000-8000-000000000001',
    patientCode: 'PAT-000210',
    fullName: 'Phạm Minh Tuấn',
    dateOfBirth: '1992-03-22',
    gender: 'MALE',
    phone: '0905551234',
    address: '22 Bạch Đằng, Hải Châu, Đà Nẵng',
    status: 'ACTIVE',
  },
  {
    id: '00000000-0000-4000-8000-000000000205',
    userId: null,
    branchId: '20000000-0000-4000-8000-000000000001',
    patientCode: 'PAT-000211',
    fullName: 'Đặng Văn Long',
    dateOfBirth: '1978-11-02',
    gender: 'MALE',
    phone: '0917778899',
    address: '9 Nguyễn Chí Thanh, Hải Châu, Đà Nẵng',
    status: 'ACTIVE',
  },
  {
    id: OTHER_PATIENT_ID,
    userId: OTHER_PATIENT_USER_ID,
    branchId: '20000000-0000-4000-8000-000000000002',
    patientCode: 'BN-2026-0099',
    fullName: 'Trần Thị Người Lạ',
    dateOfBirth: '1988-08-20',
    gender: 'FEMALE',
    phone: '0999888777',
    status: 'ACTIVE',
  },
];

export const mockPatientContacts: PatientContact[] = [
  {
    id: 'c0000000-0000-4000-8000-000000000001',
    patientId: DEMO_PATIENT_ID,
    type: 'PHONE',
    value: '0901234567',
    label: 'Di động chính',
    isPrimary: true,
  },
  {
    id: 'c0000000-0000-4000-8000-000000000002',
    patientId: DEMO_PATIENT_ID,
    type: 'EMAIL',
    value: 'patient.demo@medibook.local',
    label: 'Email cá nhân',
    isPrimary: true,
  },
];

export const mockPatientAddresses: PatientAddress[] = [
  {
    id: 'd0000000-0000-4000-8000-000000000001',
    patientId: DEMO_PATIENT_ID,
    line1: '120 Nguyễn Đình Chiểu',
    ward: 'Phường Võ Thị Sáu',
    district: 'Quận 3',
    city: 'TP. Hồ Chí Minh',
    isPrimary: true,
  },
];

export const mockEmergencyContacts: EmergencyContact[] = [
  {
    id: 'e0000000-0000-4000-8000-000000000001',
    patientId: DEMO_PATIENT_ID,
    fullName: 'Nguyễn Thị Bình',
    relationship: 'Vợ/Chồng',
    phone: '0912345678',
    isPrimary: true,
  },
];

export const mockAppointments: Appointment[] = [
  {
    id: '70000000-0000-4000-8000-000000000001',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    specialtyName: 'Nội tổng quát',
    branchId: '20000000-0000-4000-8000-000000000001',
    branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    roomName: 'Phòng 101 - Tầng 1',
    scheduledDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    startTime: '08:30',
    endTime: '08:50',
    reason: 'Khám định kỳ huyết áp',
    status: 'CONFIRMED',
  },
  {
    id: '70000000-0000-4000-8000-000000000002',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000002',
    doctorName: 'ThS. BS Trần Thu Hà',
    specialtyName: 'Tim mạch',
    branchId: '20000000-0000-4000-8000-000000000001',
    branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    roomName: 'Phòng 202 - Tim mạch',
    scheduledDate: '2026-11-10',
    startTime: '10:00',
    endTime: '10:30',
    reason: 'Tái khám tim mạch',
    status: 'NO_SHOW',
  },
  {
    id: '70000000-0000-4000-8000-000000000099',
    patientId: OTHER_PATIENT_ID,
    patientName: 'Trần Thị Người Lạ',
    doctorId: '40000000-0000-4000-8000-000000000002',
    doctorName: 'ThS. BS Trần Thu Hà',
    specialtyName: 'Tim mạch',
    branchId: '20000000-0000-4000-8000-000000000002',
    branchName: 'Cơ sở 2 — Cầu Giấy, Hà Nội',
    roomName: 'Phòng 202',
    scheduledDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    startTime: '09:30',
    endTime: '10:00',
    reason: 'Lịch của bệnh nhân khác (không được lộ)',
    status: 'CONFIRMED',
  },
  {
    id: '70000000-0000-4000-8000-000000000128',
    appointmentCode: 'AP-00128',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    specialtyName: 'Nội tổng quát',
    branchId: '20000000-0000-4000-8000-000000000001',
    branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    roomName: 'Phòng 101 - Tầng 1',
    scheduledDate: TODAY,
    startTime: localTimePlus(10),
    endTime: localTimePlus(40),
    source: 'ONLINE',
    reason: 'Khám định kỳ',
    status: 'CONFIRMED',
  },
  {
    id: '70000000-0000-4000-8000-000000000131',
    appointmentCode: 'AP-00131',
    patientId: '00000000-0000-4000-8000-000000000202',
    patientName: 'Trần Văn Nam',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    specialtyName: 'Nội tổng quát',
    branchId: '20000000-0000-4000-8000-000000000001',
    branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    roomName: 'Phòng 101 - Tầng 1',
    scheduledDate: TODAY,
    startTime: localTimePlus(20),
    endTime: localTimePlus(50),
    source: 'RECEPTION',
    status: 'CONFIRMED',
  },
  {
    id: '70000000-0000-4000-8000-000000000135',
    appointmentCode: 'AP-00135',
    patientId: '00000000-0000-4000-8000-000000000203',
    patientName: 'Lê Thu Hà',
    doctorId: '40000000-0000-4000-8000-000000000002',
    doctorName: 'ThS. BS Trần Thu Hà',
    specialtyName: 'Tim mạch',
    branchId: '20000000-0000-4000-8000-000000000001',
    branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    roomName: 'Phòng 202 - Tim mạch',
    scheduledDate: TODAY,
    startTime: localTimePlus(30),
    endTime: localTimePlus(60),
    source: 'ONLINE',
    status: 'PENDING',
  },
  {
    id: '70000000-0000-4000-8000-000000000199',
    appointmentCode: 'AP-PAST',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    specialtyName: 'Nội tổng quát',
    branchId: '20000000-0000-4000-8000-000000000001',
    branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    roomName: 'Phòng 101 - Tầng 1',
    scheduledDate: TODAY,
    startTime: localTimePlus(-60),
    endTime: localTimePlus(-30),
    source: 'ONLINE',
    status: 'CONFIRMED',
  },
  {
    id: '70000000-0000-4000-8000-000000000136',
    appointmentCode: 'AP-LATE',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    specialtyName: 'Nội tổng quát',
    branchId: '20000000-0000-4000-8000-000000000001',
    branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
    roomName: 'Phòng 101 - Tầng 1',
    scheduledDate: TODAY,
    startTime: localTimePlus(-5),
    endTime: localTimePlus(25),
    source: 'ONLINE',
    status: 'CONFIRMED',
  },
  {
    id: '70000000-0000-4000-8000-000000000198',
    appointmentCode: 'AP-OTHER-BRANCH',
    patientId: OTHER_PATIENT_ID,
    patientName: 'Trần Thị Người Lạ',
    doctorId: '40000000-0000-4000-8000-000000000003',
    doctorName: 'BS. Lê Quốc Bảo',
    specialtyName: 'Nhi khoa',
    branchId: '20000000-0000-4000-8000-000000000002',
    branchName: 'Cơ sở 2 — Cầu Giấy, Hà Nội',
    roomName: 'Phòng 203',
    scheduledDate: TODAY,
    startTime: localTimePlus(10),
    endTime: localTimePlus(40),
    source: 'ONLINE',
    status: 'CONFIRMED',
  },
];

export const mockAppointmentHistory: AppointmentHistoryEntry[] = [
  {
    id: 'hist-1',
    appointmentId: '70000000-0000-4000-8000-000000000001',
    eventType: 'CREATED',
    fromStatus: null,
    toStatus: 'CONFIRMED',
    actorRole: 'PATIENT',
    occurredAt: new Date(Date.now() - 3600_000).toISOString(),
  },
  {
    id: 'hist-2',
    appointmentId: '70000000-0000-4000-8000-000000000002',
    eventType: 'EXPIRED',
    fromStatus: 'CONFIRMED',
    toStatus: 'NO_SHOW',
    actorRole: 'SYSTEM',
    reason: 'Quá giờ check-in quy định',
    occurredAt: '2026-11-10T10:45:00.000Z',
  },
];

export const mockQueueTickets: QueueTicket[] = [
  {
    queueTicketId: '80000000-0000-4000-8000-000000000001',
    patientId: DEMO_PATIENT_ID,
    ticketCode: 'A012',
    ticketNumber: 12,
    priorityScore: 0,
    roomName: 'Phòng 101 - Nội tổng quát',
    doctorName: 'BS. CKII Nguyễn Minh An',
    status: 'WAITING',
    position: 3,
    estimatedWaitMinutes: 20,
    checkedInAt: new Date().toISOString(),
  },
  {
    queueTicketId: '80000000-0000-4000-8000-000000000099',
    patientId: OTHER_PATIENT_ID,
    ticketCode: 'B099',
    ticketNumber: 99,
    priorityScore: 0,
    roomName: 'Phòng 202 - Tim mạch',
    doctorName: 'ThS. BS Trần Thu Hà',
    status: 'WAITING',
    position: 1,
    estimatedWaitMinutes: 5,
    checkedInAt: new Date().toISOString(),
  },
];

export const mockCheckIns: CheckIn[] = [];

/** Mock-only owner field used to enforce the SELF data scope in handlers. */
export interface MockNotification extends NotificationDto {
  recipientUserId: string;
}

export const mockNotifications: MockNotification[] = [
  {
    notificationId: '90000000-0000-4000-8000-000000000001',
    recipientUserId: DEMO_PATIENT_USER_ID,
    notificationType: 'APPOINTMENT_CONFIRMED',
    title: 'Xác nhận lịch hẹn',
    body: 'Lịch hẹn khám Nội tổng quát lúc 08:30 ngày mai đã được xác nhận.',
    deepLink: '/patient/appointments',
    readAt: null,
    createdAt: new Date(Date.now() - 1800_000).toISOString(),
  },
  {
    notificationId: '90000000-0000-4000-8000-000000000002',
    recipientUserId: DEMO_PATIENT_USER_ID,
    notificationType: 'MEDICAL_RECORD_PUBLISHED',
    title: 'Hồ sơ khám đã công bố',
    body: 'Kết quả khám ngày 15/11/2026 đã sẵn sàng để xem.',
    deepLink: '/patient/records',
    readAt: new Date(Date.now() - 86_400_000).toISOString(),
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  },
  {
    notificationId: '90000000-0000-4000-8000-000000000099',
    recipientUserId: OTHER_PATIENT_USER_ID,
    notificationType: 'APPOINTMENT_CONFIRMED',
    title: 'Thông báo của bệnh nhân khác',
    body: 'Không được lộ cho patient demo.',
    deepLink: null,
    readAt: null,
    createdAt: new Date().toISOString(),
  },
];

export const mockNotificationPreferences: NotificationPreferences = {
  emailEnabled: true,
  smsEnabled: true,
  inAppEnabled: true,
  appointmentReminders: true,
  queueUpdates: true,
  clinicalResults: true,
  disabledChannels: [],
};

export const mockPublishedEncounters: PublishedEncounter[] = [
  {
    id: 'a0000000-0000-4000-8000-000000000010',
    encounterCode: 'ENC-1028',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    branchId: '20000000-0000-4000-8000-000000000001',
    specialtyName: 'Nội tổng quát',
    queueTicketId: '80000000-0000-4000-8000-000000000001',
    ticketCode: 'A012',
    visitDate: new Date().toISOString().slice(0, 10),
    chiefComplaint: 'Đau đầu, mệt mỏi kéo dài 2 ngày',
    summary: 'Bệnh nhân tỉnh, tiếp xúc tốt, đang thăm khám lâm sàng.',
    status: 'IN_PROGRESS',
    publishedAt: '',
  },
  {
    id: 'a0000000-0000-4000-8000-000000000011',
    encounterCode: 'ENC-1029',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    branchId: '20000000-0000-4000-8000-000000000001',
    specialtyName: 'Nội tổng quát',
    visitDate: new Date().toISOString().slice(0, 10),
    chiefComplaint: 'Khám kiểm tra định kỳ',
    summary: '',
    status: 'IN_PROGRESS',
    publishedAt: '',
  },
  {
    id: 'a0000000-0000-4000-8000-000000000001',
    encounterCode: 'ENC-1001',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000001',
    doctorName: 'BS. CKII Nguyễn Minh An',
    branchId: '20000000-0000-4000-8000-000000000001',
    specialtyName: 'Nội tổng quát',
    visitDate: '2026-11-15',
    summary: 'Huyết áp ổn định, tiếp tục duy trì chế độ ăn nhạt và tập thể dục nhẹ.',
    diagnosis: 'Tăng huyết áp độ 1 (kiểm soát tốt)',
    status: 'PUBLISHED',
    publishedAt: '2026-11-15T11:20:00.000Z',
  },
  {
    id: 'a0000000-0000-4000-8000-000000000002',
    encounterCode: 'ENC-0988',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000002',
    doctorName: 'BS. Trần Hoàng Nam',
    branchId: '20000000-0000-4000-8000-000000000001',
    specialtyName: 'Tim mạch',
    visitDate: '2026-08-14',
    summary: 'Nhịp tim đều, không có dấu hiệu thiếu máu cơ tim trên điện tâm đồ.',
    diagnosis: 'Theo dõi rối loạn lipid máu',
    status: 'PUBLISHED',
    publishedAt: '2026-08-14T15:00:00.000Z',
  },
  {
    id: 'a0000000-0000-4000-8000-000000000003',
    encounterCode: 'ENC-1015',
    patientId: DEMO_PATIENT_ID,
    patientName: 'Nguyễn Văn Demo',
    doctorId: '40000000-0000-4000-8000-000000000002',
    doctorName: 'BS. Lê Thị Thu Hà',
    branchId: '20000000-0000-4000-8000-000000000001',
    specialtyName: 'Nội tổng quát',
    visitDate: '2026-11-28',
    summary: 'Hồ sơ nháp chưa công bố.',
    diagnosis: 'Chưa công bố',
    status: 'DRAFT',
    publishedAt: '',
  },
  {
    id: 'a0000000-0000-4000-8000-000000000099',
    encounterCode: 'ENC-9099',
    patientId: OTHER_PATIENT_ID,
    patientName: 'Trần Thị Người Lạ',
    doctorId: '40000000-0000-4000-8000-000000000002',
    doctorName: 'ThS. BS Trần Thu Hà',
    branchId: '20000000-0000-4000-8000-000000000002',
    specialtyName: 'Tim mạch',
    visitDate: '2026-11-10',
    summary: 'Hồ sơ bệnh nhân khác (không được lộ).',
    diagnosis: 'Bảo mật',
    status: 'PUBLISHED',
    publishedAt: '2026-11-10T11:20:00.000Z',
  },
];

export const mockEncounterSymptoms: EncounterSymptom[] = [
  {
    symptomId: 's0000000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000010',
    symptomName: 'Đau đầu, mệt mỏi',
    durationText: 'Khoảng 2 ngày',
    severity: 'MODERATE',
    description: 'Đau âm ỉ vùng thái dương, tăng vào buổi chiều.',
    recordedAt: new Date().toISOString(),
  },
];

export const mockEncounterFindings: EncounterFinding[] = [
  {
    findingId: 'f0000000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000010',
    findingArea: 'Tim mạch & Huyết áp',
    findingSummary: 'Nhịp tim đều 76 l/p, không âm thổi bệnh lý.',
    vitalSigns: 'HA 125/80 mmHg, Mạch 76 l/p, Nhiệt độ 36.8°C',
    recordedAt: new Date().toISOString(),
  },
];

export const mockEncounterNotes: EncounterNote[] = [
  {
    noteId: 'n0000000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000010',
    noteType: 'CLINICAL',
    content: 'Theo dõi thêm huyết áp tại nhà sáng/chiều trong 7 ngày.',
    createdAt: new Date().toISOString(),
  },
];

export const mockEncounterDiagnoses: EncounterDiagnosis[] = [
  {
    diagnosisId: 'd0000000-0000-4000-8000-000000000010',
    encounterId: 'a0000000-0000-4000-8000-000000000010',
    diagnosisCode: 'J00',
    diagnosisName: 'Viêm mũi họng cấp',
    diagnosisKind: 'PRIMARY',
    notes: 'Chẩn đoán chính phù hợp triệu chứng lâm sàng.',
    diagnosedAt: new Date().toISOString(),
  },
  {
    diagnosisId: 'd0000000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000001',
    diagnosisCode: 'I10',
    diagnosisName: 'Tăng huyết áp độ 1 (kiểm soát tốt)',
    diagnosisKind: 'PRIMARY',
    notes: 'Huyết áp đo tại phòng khám 125/80 mmHg.',
    diagnosedAt: '2026-11-15T10:30:00.000Z',
  },
  {
    diagnosisId: 'd0000000-0000-4000-8000-000000000002',
    encounterId: 'a0000000-0000-4000-8000-000000000002',
    diagnosisCode: 'E78.5',
    diagnosisName: 'Theo dõi rối loạn lipid máu',
    diagnosisKind: 'PRIMARY',
    notes: 'LDL-C tăng nhẹ, điều chỉnh chế độ ăn.',
    diagnosedAt: '2026-08-14T14:20:00.000Z',
  },
  {
    diagnosisId: 'd0000000-0000-4000-8000-000000000099',
    encounterId: 'a0000000-0000-4000-8000-000000000099',
    diagnosisCode: 'Z00.0',
    diagnosisName: 'Chẩn đoán riêng tư bệnh nhân khác',
    diagnosisKind: 'PRIMARY',
    diagnosedAt: '2026-11-10T10:30:00.000Z',
  },
];

export const mockTestCatalog: TestCatalogItem[] = [
  {
    testCatalogId: 'tc000000-0000-4000-8000-000000000001',
    testCode: 'LAB-001',
    testName: 'Công thức máu',
    category: 'Huyết học',
    unit: 'G/L',
    referenceRange: '4.0 - 10.0',
    estimatedMinutes: 30,
    priceAmount: 120000,
    currency: 'VND',
    status: 'ACTIVE',
  },
  {
    testCatalogId: 'tc000000-0000-4000-8000-000000000002',
    testCode: 'LAB-014',
    testName: 'Đường huyết',
    category: 'Sinh hóa',
    unit: 'mmol/L',
    referenceRange: '3.9 - 6.4',
    estimatedMinutes: 15,
    priceAmount: 80000,
    currency: 'VND',
    status: 'ACTIVE',
  },
  {
    testCatalogId: 'tc000000-0000-4000-8000-000000000003',
    testCode: 'LAB-028',
    testName: 'Chức năng gan',
    category: 'Sinh hóa',
    unit: 'U/L',
    referenceRange: '7 - 40',
    estimatedMinutes: 45,
    priceAmount: 180000,
    currency: 'VND',
    status: 'ACTIVE',
  },
  {
    testCatalogId: 'tc000000-0000-4000-8000-000000000004',
    testCode: 'LAB-030',
    testName: 'Chức năng thận',
    category: 'Sinh hóa',
    unit: 'µmol/L',
    referenceRange: '62 - 106',
    estimatedMinutes: 30,
    priceAmount: 160000,
    currency: 'VND',
    status: 'ACTIVE',
  },
];

export const mockTestOrders: TestOrder[] = [
  {
    testOrderId: 'to000000-0000-4000-8000-000000000010',
    encounterId: 'a0000000-0000-4000-8000-000000000010',
    orderCode: 'XN-1028-01',
    status: 'IN_PROGRESS',
    clinicalIndication: 'Đánh giá mệt mỏi, tầm soát đường huyết',
    orderedAt: new Date().toISOString(),
  },
  {
    testOrderId: 'to000000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000001',
    orderCode: 'XN-20261115-01',
    status: 'COMPLETED',
    clinicalIndication: 'Kiểm tra sinh hóa máu định kỳ',
    orderedAt: '2026-11-15T09:15:00.000Z',
    completedAt: '2026-11-15T10:45:00.000Z',
  },
];

export const mockTestOrderItems: TestOrderItem[] = [
  {
    testOrderItemId: 'toi00000-0000-4000-8000-000000000011',
    testOrderId: 'to000000-0000-4000-8000-000000000010',
    testCatalogId: 'tc000000-0000-4000-8000-000000000001',
    testCodeSnapshot: 'LAB-001',
    testNameSnapshot: 'Công thức máu',
    unitSnapshot: 'G/L',
    referenceRangeSnapshot: '4.0 - 10.0',
    priceSnapshot: 120000,
    status: 'REQUESTED',
  },
  {
    testOrderItemId: 'toi00000-0000-4000-8000-000000000012',
    testOrderId: 'to000000-0000-4000-8000-000000000010',
    testCatalogId: 'tc000000-0000-4000-8000-000000000002',
    testCodeSnapshot: 'LAB-014',
    testNameSnapshot: 'Đường huyết',
    unitSnapshot: 'mmol/L',
    referenceRangeSnapshot: '3.9 - 6.4',
    priceSnapshot: 80000,
    status: 'IN_PROGRESS',
  },
  {
    testOrderItemId: 'toi00000-0000-4000-8000-000000000001',
    testOrderId: 'to000000-0000-4000-8000-000000000001',
    testCodeSnapshot: 'GLU',
    testNameSnapshot: 'Glucose máu lúc đói',
    status: 'COMPLETED',
  },
  {
    testOrderItemId: 'toi00000-0000-4000-8000-000000000002',
    testOrderId: 'to000000-0000-4000-8000-000000000001',
    testCodeSnapshot: 'CHOL',
    testNameSnapshot: 'Cholesterol toàn phần',
    status: 'COMPLETED',
  },
];

export const mockTestResults: TestResult[] = [
  {
    testResultId: 'tr000000-0000-4000-8000-000000000010',
    testOrderItemId: 'toi00000-0000-4000-8000-000000000012',
    resultStatus: 'PRELIMINARY',
    resultSummary: 'Giá trị tham chiếu theo catalog',
    resultData: {
      value: 5.4,
      unit: 'mmol/L',
      referenceRange: '3.9 - 6.4',
      flag: 'NORMAL',
    },
    performedAt: new Date().toISOString(),
    sourceSystem: 'MANUAL_CLINICAL',
  },
  {
    testResultId: 'tr000000-0000-4000-8000-000000000001',
    testOrderItemId: 'toi00000-0000-4000-8000-000000000001',
    resultStatus: 'FINAL',
    resultSummary: 'Trong giới hạn bình thường',
    resultData: {
      value: 5.1,
      unit: 'mmol/L',
      referenceRange: '3.9 - 6.1',
      flag: 'NORMAL',
    },
    verifiedAt: '2026-11-15T10:40:00.000Z',
    sourceSystem: 'LIS',
  },
  {
    testResultId: 'tr000000-0000-4000-8000-000000000002',
    testOrderItemId: 'toi00000-0000-4000-8000-000000000002',
    resultStatus: 'FINAL',
    resultSummary: 'Tăng nhẹ',
    resultData: {
      value: 5.4,
      unit: 'mmol/L',
      referenceRange: '< 5.2',
      flag: 'HIGH',
    },
    verifiedAt: '2026-11-15T10:42:00.000Z',
    sourceSystem: 'LIS',
  },
];

export const mockPrescriptions: Prescription[] = [
  {
    prescriptionId: 'rx000000-0000-4000-8000-000000000010',
    encounterId: 'a0000000-0000-4000-8000-000000000010',
    prescriptionCode: 'RX-1028-01',
    status: 'DRAFT',
    instructions: 'Uống sau ăn, theo dõi thêm nếu sốt cao.',
  },
  {
    prescriptionId: 'rx000000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000001',
    prescriptionCode: 'RX-20261115-01',
    status: 'ISSUED',
    instructions: 'Uống đều đặn mỗi ngày, tái khám đúng hẹn.',
    issuedAt: '2026-11-15T11:10:00.000Z',
  },
];

export const mockPrescriptionItems: PrescriptionItem[] = [
  {
    prescriptionItemId: 'rxi00000-0000-4000-8000-000000000011',
    prescriptionId: 'rx000000-0000-4000-8000-000000000010',
    medicationCode: 'PARA-500',
    medicationName: 'Paracetamol 500mg',
    strength: 'Viên nén',
    dosage: '1 viên',
    frequency: '2 lần/ngày',
    durationDays: 5,
    quantity: 10,
    usageInstruction: 'Sau ăn',
  },
  {
    prescriptionItemId: 'rxi00000-0000-4000-8000-000000000012',
    prescriptionId: 'rx000000-0000-4000-8000-000000000010',
    medicationCode: 'AMOX-500',
    medicationName: 'Amoxicillin 500mg',
    strength: 'Viên nang',
    dosage: 'Theo chỉ định',
    frequency: '1 lần/ngày',
    durationDays: 7,
    quantity: 7,
    usageInstruction: 'Sau ăn',
  },
  {
    prescriptionItemId: 'rxi00000-0000-4000-8000-000000000001',
    prescriptionId: 'rx000000-0000-4000-8000-000000000001',
    medicationCode: 'AML-5',
    medicationName: 'Amlodipine',
    strength: '5mg',
    dosage: '1 viên',
    route: 'Uống',
    frequency: '1 lần/ngày (sáng)',
    durationDays: 30,
    quantity: 30,
    usageInstruction: 'Uống sau ăn sáng.',
  },
];

export const mockFollowUpRecommendations: FollowUpRecommendation[] = [
  {
    followUpId: 'fu000000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000001',
    recommendedDate: '2026-12-15',
    recommendedAfterDays: 30,
    instructions: 'Tái khám kiểm tra huyết áp và xét nghiệm lại lipid máu.',
    createdAt: '2026-11-15T11:15:00.000Z',
  },
];

export const mockDiagnosticFiles: DiagnosticFile[] = [
  {
    fileId: 'df000000-0000-4000-8000-000000000001',
    testResultId: 'tr000000-0000-4000-8000-000000000010',
    fileName: 'KQ_DuongHuyet_241126.pdf',
    contentType: 'application/pdf',
    sizeBytes: 145408,
    uploadedAt: new Date().toISOString(),
  },
];

export const mockMedicalRecordVersions: MedicalRecordVersion[] = [
  {
    versionId: 'mrv00000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000001',
    versionNumber: 1,
    status: 'PUBLISHED',
    summarySnapshot: 'Huyết áp ổn định, tiếp tục duy trì chế độ ăn nhạt và tập thể dục nhẹ.',
    diagnosisSnapshot: 'I10 - Tăng huyết áp độ 1 (kiểm soát tốt)',
    publishedByUserId: '00000000-0000-4000-8000-000000000102',
    publishedByName: 'BS. Nguyễn Minh An',
    publishedAt: '2026-11-15T11:20:00.000Z',
  },
];

export const mockClinicalAuditLogs: ClinicalAuditLog[] = [
  {
    auditId: 'cal00000-0000-4000-8000-000000000001',
    encounterId: 'a0000000-0000-4000-8000-000000000001',
    action: 'PUBLISH',
    actorUserId: '00000000-0000-4000-8000-000000000102',
    actorName: 'BS. Nguyễn Minh An',
    actorRole: 'DOCTOR',
    occurredAt: '2026-11-15T11:20:00.000Z',
    detail: 'Công bố hồ sơ phiên bản v1',
  },
];
