/**
 * TODO(openapi-codegen): Regenerate with `npm run gen:api` once `api-contract/api-contract.yaml`
 * includes all 6 services (currently OpenAPI only covers 17 Identity operations).
 * Hand-written types below strictly match `api-contract/matrix-api.md` and `api-contract/api-contract.yaml`.
 */

export type UserRole = 'PATIENT' | 'DOCTOR' | 'RECEPTIONIST' | 'ADMIN';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
  tokenType?: 'Bearer';
}

// UI payloads collected by the auth forms. endpoints/auth.ts maps them onto
// the Identity contract DTOs ({usernameOrContact} / {username, firstName, lastName}).
export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
}

export interface RefreshRequest {
  refreshToken: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  roles: UserRole[];
  permissions: string[];
  branchId?: string | null;
  doctorId?: string | null;
  patientId?: string | null;
}

export interface Hospital {
  id: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  updatedAt?: string;
}

export interface Branch {
  id: string;
  hospitalId: string;
  code: string;
  name: string;
  address: string;
  addressLine?: string;
  phone?: string;
  status: 'ACTIVE' | 'INACTIVE';
  province?: string;
  district?: string;
  updatedAt?: string;
}

export interface Specialty {
  id: string;
  code: string;
  name: string;
  description?: string;
  status: 'ACTIVE' | 'INACTIVE';
  updatedAt?: string;
}

export interface Doctor {
  id: string;
  userId?: string | null;
  fullName: string;
  title?: string;
  bio?: string;
  experienceYears?: number;
  specialtyIds: string[];
  branchIds: string[];
  operationalStatus?: 'AVAILABLE' | 'BUSY' | 'ON_BREAK' | 'OFF_DUTY';
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
}

export interface Room {
  roomId: string;
  branchId: string;
  roomCode: string;
  roomName: string;
  floorLabel?: string;
  roomType?: string;
  status: 'ACTIVE' | 'INACTIVE';
  updatedAt?: string;
}

export type DoctorOperationalState = 'AVAILABLE' | 'BUSY' | 'ON_BREAK' | 'OFFLINE';

export interface DoctorOperationalStatus {
  doctorId: string;
  branchId?: string | null;
  roomId?: string | null;
  state: DoctorOperationalState;
  currentQueueTicketId?: string | null;
  note?: string | null;
  updatedByUserId?: string | null;
  updatedAt: string;
}

export interface MedicalService {
  id: string;
  code: string;
  name: string;
  specialtyId: string;
  durationMinutes: number;
  priceVnd?: number;
  description?: string;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface ProviderAvailabilitySlot {
  id: string;
  doctorId: string;
  branchId: string;
  roomName?: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  availableSlots: number;
  totalSlots: number;
  status: 'OPEN' | 'FULL' | 'CLOSED';
}

export interface DoctorSpecialty {
  doctorId: string;
  specialtyId: string;
  isPrimary: boolean;
}

/**
 * Contract DTOs from `api-contract/api-contract.yaml` (Provider `Hospital resources`).
 * The UI keeps its own view models above; map DTOs at the API layer.
 */
export interface HospitalDto {
  hospitalId?: string;
  hospitalCode: string;
  hospitalName: string;
  phone?: string;
  email?: string;
  website?: string;
  description?: string;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt?: string;
  updatedAt?: string;
}

export interface BranchDto {
  branchId?: string;
  hospitalId: string;
  branchCode: string;
  branchName: string;
  addressLine?: string;
  ward?: string;
  district?: string;
  province?: string;
  country: string;
  phone?: string;
  openingHours: Record<string, unknown>;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt?: string;
  updatedAt?: string;
}

export interface SpecialtyDto {
  specialtyId?: string;
  specialtyCode: string;
  specialtyName: string;
  description?: string;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt?: string;
  updatedAt?: string;
}

export interface DoctorDto {
  doctorId?: string;
  userId?: string;
  doctorCode: string;
  licenseNumber?: string;
  firstName: string;
  lastName: string;
  displayName?: string;
  academicTitle?: string;
  qualification?: string;
  biography?: string;
  avatarUrl?: string;
  workStatus: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  createdAt?: string;
  updatedAt?: string;
}

export interface DoctorSpecialtyDto {
  doctorId: string;
  specialtyId: string;
  isPrimary: boolean;
  createdAt?: string;
}

export interface MedicalServiceDto {
  medicalServiceId?: string;
  serviceCode: string;
  specialtyId?: string;
  serviceName: string;
  serviceType: string;
  description?: string;
  defaultDurationMinutes?: number;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt?: string;
  updatedAt?: string;
}

export interface RoomDto {
  roomId?: string;
  branchId: string;
  roomCode: string;
  roomName: string;
  floorLabel?: string;
  roomType?: string;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt?: string;
  updatedAt?: string;
}

export type DoctorScheduleStatus = 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
export type DoctorLeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface DoctorSchedule {
  scheduleId: string;
  doctorId: string;
  specialtyId?: string;
  branchId: string;
  roomId?: string;
  shiftId?: string;
  startsAt: string; // ISO date-time UTC
  endsAt: string; // ISO date-time UTC
  status: DoctorScheduleStatus;
  publishedAt?: string;
  scheduleVersion?: number;
}

export interface DoctorLeave {
  leaveId: string;
  doctorId: string;
  startsAt: string;
  endsAt: string;
  reason?: string;
  status: DoctorLeaveStatus;
  requestedByUserId?: string;
  reviewedByUserId?: string;
  reviewedAt?: string;
}

export interface CreateDoctorScheduleRequest {
  doctorId: string;
  specialtyId: string;
  branchId: string;
  roomId?: string;
  shiftId?: string;
  startsAt: string;
  endsAt: string;
  status?: DoctorScheduleStatus;
}

export interface PatchDoctorScheduleRequest {
  doctorId?: string;
  specialtyId?: string;
  branchId?: string;
  roomId?: string;
  shiftId?: string;
  startsAt?: string;
  endsAt?: string;
  status?: DoctorScheduleStatus;
}

export interface CreateDoctorLeaveRequest {
  doctorId: string;
  startsAt: string;
  endsAt: string;
  reason?: string;
  status?: 'PENDING';
}

export interface PatchDoctorLeaveRequest {
  doctorId?: string;
  startsAt?: string;
  endsAt?: string;
  reason?: string;
  status?: DoctorLeaveStatus;
}

export interface LeaveDecisionRequest {
  decision: 'APPROVED' | 'REJECTED';
  reason?: string;
}

export interface WorkShift {
  shiftId: string;
  branchId: string;
  shiftCode: string;
  shiftName: string;
  startsAtTime: string;
  endsAtTime: string;
  slotDurationMinutes?: number;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt?: string;
}

export interface Holiday {
  holidayId: string;
  branchId?: string | null;
  holidayDate: string;
  name: string;
  description?: string;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface PatientProfile {
  id: string;
  userId?: string | null;
  branchId?: string;
  patientCode: string;
  fullName: string;
  dateOfBirth?: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  phone?: string;
  address?: string;
  status?: 'ACTIVE' | 'INACTIVE';
}

export interface CreatePatientRequest {
  fullName: string;
  userId?: string;
  dateOfBirth: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  phone: string;
  address?: string;
  branchId?: string;
}

export interface UpdatePatientRequest {
  fullName?: string;
  dateOfBirth?: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  phone?: string;
  address?: string;
}

export interface PatientContact {
  id: string;
  patientId: string;
  type: 'PHONE' | 'EMAIL';
  value: string;
  label?: string;
  isPrimary: boolean;
}

export interface UpsertPatientContactRequest {
  type: 'PHONE' | 'EMAIL';
  value: string;
  label?: string;
  isPrimary?: boolean;
}

export interface PatientAddress {
  id: string;
  patientId: string;
  line1: string;
  ward?: string;
  district?: string;
  city: string;
  isPrimary: boolean;
}

export interface UpsertPatientAddressRequest {
  line1: string;
  ward?: string;
  district?: string;
  city: string;
  isPrimary?: boolean;
}

export interface EmergencyContact {
  id: string;
  patientId: string;
  fullName: string;
  relationship: string;
  phone: string;
  isPrimary?: boolean;
}

export interface UpsertEmergencyContactRequest {
  fullName: string;
  relationship: string;
  phone: string;
  isPrimary?: boolean;
}

export type AppointmentStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW'
  | 'EXPIRED';

/**
 * UI view model derived from the contract `Appointment`.
 * `scheduledDate`/`startTime`/`endTime` are display helpers, not wire fields.
 * Name fields are optional demo enrichment (the contract returns ids only).
 */
export interface Appointment {
  id: string;
  appointmentCode?: string;
  patientId: string;
  patientName?: string;
  doctorId: string;
  doctorName?: string;
  specialtyId?: string | null;
  specialtyName?: string;
  branchId: string;
  branchName?: string;
  roomId?: string | null;
  roomName?: string;
  slotId?: string;
  scheduledAt?: string; // ISO 8601
  scheduledDate: string; // YYYY-MM-DD (ICT)
  startTime: string; // HH:mm (ICT)
  endTime?: string; // HH:mm (ICT) — not part of the contract
  source?: 'ONLINE' | 'RECEPTION';
  reason?: string;
  status: AppointmentStatus;
  queueTicketId?: string | null;
}

/** Contract `Appointment` DTO. */
export interface AppointmentDto {
  appointmentId: string;
  appointmentCode: string;
  patientId: string;
  doctorId: string;
  branchId: string;
  roomId?: string | null;
  specialtyId?: string | null;
  slotId: string;
  source: 'ONLINE' | 'RECEPTION';
  status: AppointmentStatus;
  scheduledAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  queueTicketId?: string | null;
  createdByUserId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** Demo/mock enrichment only; the contract does not return these. */
  patientName?: string;
  doctorName?: string;
  specialtyName?: string;
  branchName?: string;
  roomName?: string;
  endTime?: string;
  reason?: string;
}

/** Contract `AppointmentHistory` DTO. */
export interface AppointmentHistoryDto {
  historyId: string;
  appointmentId: string;
  actionCode: string;
  fromStatus?: string | null;
  toStatus: string;
  reason?: string | null;
  actorUserId?: string | null;
  occurredAt: string;
}

export interface AppointmentHistoryEntry {
  id: string;
  appointmentId: string;
  eventType: string;
  fromStatus?: string | null;
  toStatus: string;
  actorRole?: string;
  reason?: string;
  occurredAt: string;
}

export interface RescheduleAppointmentRequest {
  newSlotId: string;
  reason?: string;
}

export interface CancelAppointmentRequest {
  reason: string;
}

export type QueueTicketSource = 'APPOINTMENT' | 'WALK_IN';

export type QueueTicketStatus =
  | 'WAITING'
  | 'CALLED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'LATE'
  | 'NO_SHOW'
  | 'TRANSFERRED'
  | 'CANCELLED';

export interface QueueTicket {
  queueTicketId: string;
  appointmentId?: string | null;
  patientId: string;
  doctorId?: string;
  branchId?: string;
  source?: QueueTicketSource;
  ticketCode: string;
  ticketNumber: number;
  priorityScore?: number;
  roomId?: string | null;
  roomName?: string;
  doctorName?: string;
  status: QueueTicketStatus;
  position: number | null;
  estimatedWaitMinutes: number | null;
  checkedInAt: string;
  calledAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface CallNextQueueTicketRequest {
  roomId?: string;
}

export interface SetDoctorOperationalStatusRequest {
  state: DoctorOperationalState;
  roomId?: string;
  note?: string;
}

export interface QueueTicketEvent {
  queueEventId: string;
  queueTicketId: string;
  eventType: string;
  fromStatus?: QueueTicketStatus;
  toStatus?: QueueTicketStatus;
  actorUserId?: string;
  reason?: string;
  occurredAt: string;
}

export interface QueueAssignment {
  assignmentId: string;
  doctorId: string;
  roomId?: string;
  assignedByUserId?: string;
  assignedAt: string;
  unassignedAt?: string;
  reason?: string;
}

export interface DispatchQueueTicketRequest {
  doctorId: string;
  roomId?: string;
}

export interface TransferQueueTicketRequest {
  toDoctorId: string;
  toRoomId?: string;
  reason: string;
}

export interface ReprioritizeQueueTicketRequest {
  priorityScore: number;
  reason: string;
}

export type CheckInMethod = 'ONLINE' | 'RECEPTION' | 'SELF_SERVICE';
export type ArrivalType = 'ON_TIME' | 'LATE_WITHIN_GRACE';

export interface CheckIn {
  checkInId: string;
  appointmentId: string;
  patientId: string;
  checkedInAt: string;
  checkInMethod: CheckInMethod;
  arrivalType: ArrivalType;
  queueTicket: QueueTicket;
  createdAt?: string;
}

export interface CheckInRequest {
  appointmentId: string;
  checkInMethod?: CheckInMethod;
}

export interface ReasonRequest {
  reason?: string;
}

export interface CreateWalkInRequest {
  patientId: string;
  branchId: string;
  specialtyId?: string;
  requestedDoctorId?: string;
  reason?: string;
}

export interface WalkInTicket {
  walkInTicketId: string;
  patientId: string;
  branchId: string;
  specialtyId?: string | null;
  requestedDoctorId?: string | null;
  reason?: string | null;
  queueTicket: QueueTicket;
}

/** Contract DTO for `Notification` in api-contract.yaml. */
export interface NotificationDto {
  notificationId: string;
  notificationType: string;
  title: string;
  body: string;
  deepLink: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface PagedNotificationsEnvelope {
  data: {
    items: NotificationDto[];
    page: number;
    pageSize: number;
    total: number;
  };
  requestId: string;
}

export interface NotificationEnvelope {
  data: NotificationDto;
  requestId: string;
}

export interface MarkAllReadEnvelope {
  data: { updatedCount: number };
  requestId: string;
}

/** UI view model: flattened from the contract DTO for existing components. */
export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  deepLink: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationPreferences {
  emailEnabled: boolean;
  smsEnabled: boolean;
  inAppEnabled: boolean;
  appointmentReminders: boolean;
  queueUpdates: boolean;
  clinicalResults: boolean;
  /** Channels disabled by clinic policy (cannot be toggled on by user). */
  disabledChannels?: ('EMAIL' | 'SMS' | 'IN_APP')[];
}

export interface UpdateNotificationPreferencesRequest {
  emailEnabled: boolean;
  smsEnabled: boolean;
  inAppEnabled: boolean;
  appointmentReminders: boolean;
  queueUpdates: boolean;
  clinicalResults: boolean;
}

export interface PublishedEncounter {
  id: string;
  encounterCode?: string;
  patientId: string;
  patientName?: string;
  doctorId?: string;
  doctorName: string;
  branchId?: string;
  specialtyName?: string;
  appointmentId?: string | null;
  queueTicketId?: string | null;
  ticketCode?: string;
  specialtyId?: string;
  startedAt?: string;
  visitDate: string; // YYYY-MM-DD
  chiefComplaint?: string;
  summary?: string;
  summaryNoteId?: string;
  diagnosis?: string;
  status: 'PUBLISHED' | 'DRAFT' | 'IN_PROGRESS' | 'PENDING_RESULTS' | 'READY_FOR_REVIEW' | 'COMPLETED';
  publishedAt: string;
  recordVersion?: number;
}

export interface CreateEncounterRequest {
  patientId: string;
  doctorId?: string;
  branchId?: string;
  queueTicketId?: string;
  chiefComplaint?: string;
}

// Wire shape of PATCH /clinical/encounters/:id (contract
// PatchMedicalEncountersRequest / UpdateEncounterDto): only chiefComplaint,
// status, expectedVersion and reason are accepted — there is NO summary or
// diagnosis field (the clinical summary is persisted as a clinical note).
export interface UpdateEncounterRequest {
  chiefComplaint?: string | null;
  status?: PublishedEncounter['status'];
  expectedVersion?: number;
  reason?: string;
}

export interface EncounterSymptom {
  symptomId: string;
  encounterId: string;
  symptomName: string;
  durationText?: string;
  onsetAt?: string | null;
  severity?: 'MILD' | 'MODERATE' | 'SEVERE';
  description?: string;
  recordedAt: string;
}

// Wire shape of POST/PATCH encounter symptoms (contract
// CreateEncounterSymptomsRequest / CreateSymptomDto): severity is an integer
// 1–10 and the onset is an ISO date-time; there is no durationText field.
export interface CreateEncounterSymptomRequest {
  symptomName: string;
  onsetAt?: string | null;
  severity?: number | null;
  description?: string | null;
}

export type UpdateEncounterSymptomRequest = Partial<CreateEncounterSymptomRequest>;

export interface EncounterFinding {
  findingId: string;
  encounterId: string;
  findingArea: string;
  findingSummary: string;
  vitalSigns?: string;
  recordedAt: string;
  // Wire-only fields returned by the real Clinical API.
  bodySystem?: string | null;
  findingName?: string;
  findingValue?: string | null;
  notes?: string | null;
  createdAt?: string;
}

// Wire shape of POST/PATCH encounter findings (contract
// CreateExaminationFindingsRequest / CreateFindingDto).
export interface CreateEncounterFindingRequest {
  bodySystem?: string | null;
  findingName: string;
  findingValue?: string | null;
  unit?: string | null;
  referenceRange?: string | null;
  isAbnormal?: boolean | null;
  notes?: string | null;
}

export type UpdateEncounterFindingRequest = Partial<CreateEncounterFindingRequest>;

export interface EncounterNote {
  noteId: string;
  encounterId: string;
  noteType: 'CLINICAL' | 'PROGRESS' | 'COUNSELING' | 'SUMMARY';
  content: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CreateEncounterNoteRequest {
  noteType?: 'CLINICAL' | 'PROGRESS' | 'COUNSELING' | 'SUMMARY';
  content: string;
}

export interface UpdateEncounterNoteRequest {
  noteType?: 'CLINICAL' | 'PROGRESS' | 'COUNSELING' | 'SUMMARY';
  content?: string;
}

export interface EncounterDiagnosis {
  diagnosisId: string;
  encounterId: string;
  diagnosisCode?: string;
  diagnosisName: string;
  diagnosisKind: 'PRIMARY' | 'SECONDARY';
  notes?: string;
  diagnosedAt: string;
}

export interface CreateEncounterDiagnosisRequest {
  diagnosisCode?: string;
  diagnosisName: string;
  diagnosisKind: 'PRIMARY' | 'SECONDARY';
  notes?: string;
}

export type UpdateEncounterDiagnosisRequest = Partial<CreateEncounterDiagnosisRequest>;

export interface TestCatalogItem {
  testCatalogId: string;
  testCode: string;
  testName: string;
  category: string;
  unit?: string;
  referenceRange?: string;
  estimatedMinutes?: number;
  priceAmount?: number | null;
  currency?: string;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface TestOrder {
  testOrderId: string;
  encounterId: string;
  orderCode: string;
  status: 'REQUESTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  clinicalIndication?: string;
  orderedAt: string;
  completedAt?: string;
}

export interface CreateTestOrderRequest {
  clinicalIndication?: string;
}

export interface UpdateTestOrderRequest {
  status?: 'REQUESTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  clinicalIndication?: string;
}

export interface TestOrderItem {
  testOrderItemId: string;
  testOrderId: string;
  testCatalogId?: string;
  testCodeSnapshot?: string;
  testNameSnapshot: string;
  unitSnapshot?: string;
  referenceRangeSnapshot?: string;
  priceSnapshot?: number;
  status: 'REQUESTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  createdAt?: string;
}

export interface CreateTestOrderItemRequest {
  testCatalogId: string;
}

export interface ChangeTestOrderItemStatusRequest {
  status: 'REQUESTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
}

export interface TestResult {
  testResultId: string;
  testOrderItemId: string;
  resultStatus: 'PENDING' | 'PRELIMINARY' | 'FINAL' | 'AMENDED';
  resultSummary?: string;
  resultData: {
    value?: string | number;
    unit?: string;
    referenceRange?: string;
    flag?: 'NORMAL' | 'HIGH' | 'LOW';
    [key: string]: unknown;
  };
  performedAt?: string;
  verifiedAt?: string;
  sourceSystem: string;
}

export interface CreateTestResultRequest {
  resultStatus?: 'PENDING' | 'PRELIMINARY';
  resultSummary?: string;
  resultData: {
    value?: string | number;
    unit?: string;
    referenceRange?: string;
    flag?: 'NORMAL' | 'HIGH' | 'LOW';
  };
}

export interface UpdateTestResultRequest {
  resultSummary?: string;
  resultData?: {
    value?: string | number;
    unit?: string;
    referenceRange?: string;
    flag?: 'NORMAL' | 'HIGH' | 'LOW';
  };
}

export interface VerifyTestResultRequest {
  confirm: boolean;
}

export interface DiagnosticFile {
  fileId: string;
  testResultId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  fileUrl?: string;
  uploadedAt: string;
}

export interface CreateDiagnosticFileRequest {
  fileName: string;
  objectStorageKey: string;
  contentType: string;
  fileSizeBytes: number;
}

export interface Prescription {
  prescriptionId: string;
  encounterId: string;
  prescriptionCode?: string;
  status: 'DRAFT' | 'ISSUED' | 'CANCELLED';
  instructions?: string;
  issuedAt?: string;
}

export interface CreatePrescriptionRequest {
  instructions?: string;
}

export interface UpdatePrescriptionRequest {
  instructions?: string;
  status?: 'DRAFT' | 'ISSUED' | 'CANCELLED';
}

export interface PrescriptionItem {
  prescriptionItemId: string;
  prescriptionId: string;
  medicationCode?: string;
  medicationName: string;
  strength?: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  durationDays?: number;
  quantity?: number;
  usageInstruction?: string;
}

export interface CreatePrescriptionItemRequest {
  medicationCode?: string;
  medicationName: string;
  strength?: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  durationDays?: number;
  quantity?: number;
  usageInstruction?: string;
}

export type UpdatePrescriptionItemRequest = Partial<CreatePrescriptionItemRequest>;

export interface FollowUpRecommendation {
  followUpId: string;
  encounterId: string;
  recommendedDate?: string;
  recommendedAfterDays?: number;
  specialtyId?: string;
  specialtyName?: string;
  instructions?: string;
  createdAt?: string;
}

export interface CreateFollowUpRequest {
  reminderAt: string;
  recommendedDate?: string;
  recommendedAfterDays?: number;
  specialtyId?: string;
  specialtyName?: string;
  instructions?: string;
}

export type UpdateFollowUpRequest = Partial<CreateFollowUpRequest>;

export interface MedicalRecordVersion {
  versionId: string;
  encounterId: string;
  versionNumber: number;
  status: 'PUBLISHED';
  summarySnapshot?: string;
  diagnosisSnapshot?: string;
  publishedByUserId?: string;
  publishedByName?: string;
  publishedAt: string;
}

export interface ClinicalAuditLog {
  auditId: string;
  encounterId: string;
  action: 'COMPLETE' | 'PUBLISH' | 'UPDATE';
  actorUserId: string;
  actorName: string;
  actorRole: string;
  occurredAt: string;
  detail?: string;
}

export interface EncounterChecklistItem {
  key: string;
  label: string;
  description: string;
  passed: boolean;
}

export interface EncounterSummary {
  encounter: PublishedEncounter;
  symptomsCount: number;
  findingsCount: number;
  diagnosesCount: number;
  notesCount: number;
  prescriptionsCount: number;
  testOrdersCount: number;
  primaryDiagnosis?: string;
  nextVersionNumber: number;
  canComplete: boolean;
  canPublish: boolean;
  checklist: EncounterChecklistItem[];
}

export interface PatientCountStatistic {
  profileStatus: string;
  patientCount: number;
}

export interface AppointmentDailyStatistic {
  date: string;
  branchId?: string | null;
  totalAppointments: number;
  byStatus: Record<string, number>;
}

export interface QueueDailyStatistic {
  date: string;
  branchId?: string | null;
  totalTickets: number;
  completedTickets: number;
  noShowTickets: number;
  averageWaitMinutes: number | null;
}

export interface NoShowStatistic {
  date: string;
  branchId?: string | null;
  doctorId?: string | null;
  appointmentCount: number;
  noShowCount: number;
  noShowRate: number;
}

export interface QueueWaitTimeStatistic {
  fromDate: string;
  toDate: string;
  branchId?: string | null;
  ticketsSampled: number;
  averageWaitMinutes: number | null;
  p50WaitMinutes: number | null;
  p90WaitMinutes: number | null;
  averageServiceMinutes: number | null;
}

export interface CompletedEncountersByDoctorItem {
  doctorId: string;
  specialtyId?: string | null;
  completedCount: number;
}

export interface SlotAvailabilityItem {
  slotId: string;
  doctorId: string;
  specialtyId?: string | null;
  branchId: string;
  roomId?: string | null;
  date: string; // YYYY-MM-DD (ICT)
  startTime: string; // HH:mm (ICT)
  endTime: string; // HH:mm (ICT)
  remaining: number;
  status: 'AVAILABLE' | 'HELD' | 'BOOKED' | 'UNAVAILABLE';
  priceVnd?: number;
}

/** Contract `AvailableSlot` DTO. */
export interface AvailableSlotDto {
  slotId: string;
  roomId?: string | null;
  startsAt: string;
  endsAt: string;
  remainingCapacity: number;
}

/** Contract `SlotAvailability` DTO (grouped by date/branch/doctor/specialty). */
export interface SlotAvailabilityDto {
  date: string;
  branchId: string;
  doctorId: string;
  specialtyId?: string | null;
  slots: AvailableSlotDto[];
}

export interface SlotReservation {
  reservationId: string;
  slotId: string;
  patientId: string;
  status: 'HELD' | 'CONVERTED' | 'EXPIRED' | 'RELEASED';
  reservedAt?: string;
  expiresAt: string; // ISO timestamp
  appointmentId?: string | null;
  // Trường hiển thị phụ do mock trả kèm để UI không phải join lại slot.
  doctorId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
}

export interface CreateSlotReservationRequest {
  slotId: string;
  patientId: string;
}

export interface ConvertSlotReservationRequest {
  reason?: string;
}

export interface CreateAppointmentRequest {
  slotId: string;
  patientId: string;
  reservationId?: string;
  source?: 'ONLINE' | 'RECEPTION';
  note?: string;
}

export type IamUserStatus = 'PENDING' | 'ACTIVE' | 'LOCKED' | 'DISABLED';
export type IamDataScope = 'SELF' | 'ASSIGNED' | 'BRANCH' | 'GLOBAL';

export interface IamDataScopeAssignment {
  roleCode?: string;
  scopeType: IamDataScope;
  scopeId?: string | null;
}

export interface IamUserRecord {
  userId: string;
  username: string;
  email: string;
  fullName: string;
  phone?: string | null;
  roles: UserRole[];
  dataScope: IamDataScope;
  dataScopes?: IamDataScopeAssignment[];
  permissions: string[];
  status: IamUserStatus;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IamUserSession {
  sessionId: string;
  userId: string;
  clientLabel: string;
  ipMasked: string;
  createdAt: string;
  lastActiveAt: string;
  status: 'ACTIVE' | 'REVOKED';
}

export interface IdentityAuditLog {
  id: string;
  occurredAt: string;
  actorUserId: string;
  actorEmail: string;
  targetUserId?: string;
  targetEmail?: string;
  action: 'SET_USER_STATUS' | 'REVOKE_SESSION' | 'LOGIN_SUCCESS';
  detail: string;
}

export interface DoctorAssignment {
  id: string;
  doctorId: string;
  branchId: string;
  roomId: string;
  specialtyId: string;
  shiftLabel?: string;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface ServicePrice {
  id: string;
  medicalServiceId: string;
  version: number;
  priceVnd: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  createdAt: string;
}

export interface BookingPolicy {
  policyId: string;
  policyName: string;
  policyType: string;
  maxAdvanceBookingDays: number;
  maxAdvanceCheckinDays: number;
  minAdvanceBookingDays: number;
  cancellationWindowMinutes: number;
  noShowThresholdMinutes: number;
  allowOnlineCancellation: boolean;
  allowOnlineReschedule: boolean;
  defaultSlotDurationMinutes: number;
  defaultSlotCapacity: number;
  version?: number;
  updatedAt?: string;
}

export interface UpdateBookingPolicyRequest {
  maxAdvanceBookingDays: number;
  maxAdvanceCheckinDays: number;
  minAdvanceBookingDays: number;
  cancellationWindowMinutes: number;
  noShowThresholdMinutes: number;
  allowOnlineCancellation: boolean;
  allowOnlineReschedule: boolean;
  defaultSlotDurationMinutes: number;
  defaultSlotCapacity: number;
}

export interface QueuePolicy {
  policyId: string;
  onTimePriorityScore: number;
  latePriorityScore: number;
  walkInPriorityScore: number;
  gracePeriodMinutes: number;
  averageConsultationMinutes: number;
  version?: number;
  updatedAt?: string;
}

export interface UpdateQueuePolicyRequest {
  onTimePriorityScore: number;
  latePriorityScore: number;
  walkInPriorityScore: number;
  gracePeriodMinutes: number;
  averageConsultationMinutes: number;
}

export type NotificationChannelType = 'EMAIL' | 'SMS' | 'IN_APP';

export interface NotificationChannelConfig {
  notificationChannelId: string;
  channelType: NotificationChannelType;
  name: string;
  providerLabel: string;
  enabled: boolean;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface NotificationTemplateConfig {
  notificationTemplateId: string;
  notificationChannelId?: string;
  locale?: string;
  version?: number;
  code: string;
  name: string;
  channelType: NotificationChannelType;
  bodyTemplate: string;
  variables: string[];
  status: 'ACTIVE' | 'INACTIVE';
}

export interface ReminderJob {
  reminderJobId: string;
  jobCode: string;
  jobType: string;
  notificationId: string;
  scheduledAt: string;
  status: 'SCHEDULED' | 'SENT' | 'RETRY' | 'CANCELLED';
  channelType: NotificationChannelType;
  targetLabel: string;
}

export interface ReminderAttempt {
  attemptId: string;
  reminderJobId: string;
  attemptNumber: number;
  status: 'SUCCESS' | 'FAILED' | 'RETRYING';
  attemptedAt: string;
  errorMessage?: string;
}

export interface NotificationDeliveryLog {
  deliveryLogId: string;
  notificationId: string;
  channelType: NotificationChannelType;
  attemptCount: number;
  status: 'DELIVERED' | 'FAILED' | 'RETRYING';
  errorMessage?: string;
  lastAttemptAt: string;
}

export interface NotificationAuditLog {
  id: string;
  occurredAt: string;
  actorUserId: string;
  actorEmail: string;
  action: string;
  channelType?: string;
  templateCode?: string;
  detail: string;
}

export interface ServiceAuditLogEntry {
  id: string;
  occurredAt: string;
  service: string;
  actorUserId: string;
  actorLabel: string;
  action: string;
  branchId?: string | null;
  resourceId?: string;
  result: string;
  detail: string;
}

export interface ScheduleAffectedAppointment {
  affectedId: string;
  appointmentId: string;
  scheduleId: string;
  branchId: string;
  doctorId: string;
  changeType: 'CANCELLED' | 'LEAVE_APPROVED' | 'UPDATED';
  scheduledAt: string;
  detectedAt: string;
  resolvedAt: string | null;
}
