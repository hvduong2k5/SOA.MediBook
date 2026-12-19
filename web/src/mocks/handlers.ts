import { http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import { generateUuid } from '@/lib/correlation';
import { ictDateOf, ictDateTimeUtc } from '@/lib/clinicTime';
import type {
  Appointment,
  AppointmentDto,
  AppointmentHistoryDto,
  AppointmentHistoryEntry,
  BookingPolicy,
  Branch,
  CancelAppointmentRequest,
  ChangeTestOrderItemStatusRequest,
  CheckIn,
  CheckInRequest,
  ClinicalAuditLog,
  ConvertSlotReservationRequest,
  CreateAppointmentRequest,
  CreateDiagnosticFileRequest,
  CreateFollowUpRequest,
  CreatePatientRequest,
  CreatePrescriptionItemRequest,
  CreatePrescriptionRequest,
  CreateSlotReservationRequest,
  CreateTestOrderItemRequest,
  CreateTestOrderRequest,
  CreateTestResultRequest,
  CreateWalkInRequest,
  CreateDoctorLeaveRequest,
  CreateDoctorScheduleRequest,
  CreateEncounterDiagnosisRequest,
  CreateEncounterFindingRequest,
  CreateEncounterNoteRequest,
  CreateEncounterRequest,
  CreateEncounterSymptomRequest,
  CurrentUser,
  DiagnosticFile,
  Doctor,
  DoctorAssignment,
  DoctorLeave,
  DoctorSchedule,
  Holiday,
  Hospital,
  MedicalService,
  Room,
  ServicePrice,
  Specialty,
  EncounterDiagnosis,
  EncounterFinding,
  EncounterNote,
  EncounterSymptom,
  PublishedEncounter,
  FollowUpRecommendation,
  IamUserRecord,
  IamUserSession,
  IamUserStatus,
  IdentityAuditLog,
  LeaveDecisionRequest,
  MedicalRecordVersion,
  NotificationAuditLog,
  NotificationChannelConfig,
  NotificationChannelType,
  NotificationDeliveryLog,
  NotificationDto,
  NotificationTemplateConfig,
  PatchDoctorLeaveRequest,
  PatchDoctorScheduleRequest,
  PatientProfile,
  Prescription,
  PrescriptionItem,
  QueuePolicy,
  QueueTicket,
  ReasonRequest,
  RefreshRequest,
  ReminderAttempt,
  ReminderJob,
  RescheduleAppointmentRequest,
  ScheduleAffectedAppointment,
  ServiceAuditLogEntry,
  SlotAvailabilityDto,
  SlotAvailabilityItem,
  SlotReservation,
  TestOrder,
  TestOrderItem,
  TestResult,
  UpdateEncounterDiagnosisRequest,
  UpdateEncounterFindingRequest,
  UpdateBookingPolicyRequest,
  UpdateEncounterNoteRequest,
  UpdateQueuePolicyRequest,
  UpdateEncounterRequest,
  UpdateEncounterSymptomRequest,
  UpdateFollowUpRequest,
  UpdateNotificationPreferencesRequest,
  UpdatePatientRequest,
  UpdatePrescriptionItemRequest,
  UpdatePrescriptionRequest,
  UpdateTestOrderRequest,
  UpdateTestResultRequest,
  UpsertEmergencyContactRequest,
  UpsertPatientAddressRequest,
  UpsertPatientContactRequest,
  WalkInTicket,
  WorkShift,
} from '@/api/types';
import {
  makeMockTokensForEmail,
  mockCurrentUser,
  mockUsersByEmail,
} from '@/mocks/fixtures/auth';
import {
  buildMockDoctorSchedules,
  mockBranches,
  mockDoctorAssignments,
  mockDoctors,
  mockDoctorSpecialties,
  mockHospitals,
  mockMedicalServices,
  mockProviderAvailability,
  mockServicePrices,
  mockSpecialties,
} from '@/mocks/fixtures/catalog';
import {
  paginateCatalog,
  toBranchDto,
  toDoctorDto,
  toDoctorSpecialtyDto,
  toHospitalDto,
  toMedicalServiceDto,
  toRoomDto,
  toSpecialtyDto,
} from '@/mocks/catalogResponses';
import {
  mockDoctorStatuses,
  mockQueueBoardTickets,
  mockRooms,
} from '@/mocks/fixtures/queueBoard';
import {
  getMockHolidays,
  getMockLeaves,
  getMockSchedules,
  getMockWorkShifts,
} from '@/mocks/fixtures/providerSchedule';
import {
  mockAppointmentHistory,
  mockAppointments,
  mockCheckIns,
  mockClinicalAuditLogs,
  mockDiagnosticFiles,
  mockEmergencyContacts,
  mockEncounterDiagnoses,
  mockEncounterFindings,
  mockEncounterNotes,
  mockEncounterSymptoms,
  mockFollowUpRecommendations,
  mockMedicalRecordVersions,
  mockNotificationPreferences,
  mockNotifications,
  mockPatientAddresses,
  mockPatientContacts,
  mockPatientProfiles,
  mockPrescriptionItems,
  mockPrescriptions,
  mockPublishedEncounters,
  mockQueueTickets,
  mockTestCatalog,
  mockTestOrderItems,
  mockTestOrders,
  mockTestResults,
} from '@/mocks/fixtures/patientDashboard';
import {
  mockIamSessionsSeed,
  mockIamUsersSeed,
  mockIdentityAuditLogsSeed,
} from '@/mocks/fixtures/adminIam';
import {
  mockBookingPolicySeed,
  mockQueuePolicySeed,
} from '@/mocks/fixtures/adminPolicies';
import {
  mockDeliveryLogsSeed,
  mockNotificationAuditLogsSeed,
  mockNotificationChannelsSeed,
  mockNotificationTemplatesSeed,
  mockReminderAttemptsSeed,
  mockReminderJobsSeed,
} from '@/mocks/fixtures/adminNotifications';
import {
  mockPatientAuditLogsSeed,
  mockProviderAuditLogsSeed,
  mockSchedulingAuditLogsSeed,
} from '@/mocks/fixtures/adminAudit';
import { mockAffectedAppointmentsSeed } from '@/mocks/fixtures/affectedAppointments';

const mockAffectedAppointments: ScheduleAffectedAppointment[] = mockAffectedAppointmentsSeed.map(
  (item) => ({ ...item }),
);

function autoResolveAffectedByAppointment(appointmentId: string): void {
  const now = new Date().toISOString();
  for (const row of mockAffectedAppointments) {
    if (row.appointmentId === appointmentId && row.resolvedAt === null) {
      row.resolvedAt = now;
    }
  }
}

const mockBookingPolicy: BookingPolicy = { ...mockBookingPolicySeed };
const mockQueuePolicy: QueuePolicy = { ...mockQueuePolicySeed };
const mockNotificationChannels: NotificationChannelConfig[] = mockNotificationChannelsSeed.map((c) => ({ ...c }));
const mockNotificationTemplates: NotificationTemplateConfig[] = mockNotificationTemplatesSeed.map((t) => ({
  ...t,
  variables: [...t.variables],
}));
const mockReminderJobs: ReminderJob[] = mockReminderJobsSeed.map((j) => ({ ...j }));
const mockReminderAttempts: ReminderAttempt[] = mockReminderAttemptsSeed.map((a) => ({ ...a }));
const mockDeliveryLogs: NotificationDeliveryLog[] = mockDeliveryLogsSeed.map((d) => ({ ...d }));
const mockNotificationAuditLogs: NotificationAuditLog[] = mockNotificationAuditLogsSeed.map((a) => ({ ...a }));

function toNotificationDto(notification: (typeof mockNotifications)[number]): NotificationDto {
  return {
    notificationId: notification.notificationId,
    notificationType: notification.notificationType,
    title: notification.title,
    body: notification.body,
    deepLink: notification.deepLink,
    readAt: notification.readAt,
    createdAt: notification.createdAt,
  };
}

const mockIamUsers: IamUserRecord[] = mockIamUsersSeed.map((u) => ({ ...u, roles: [...u.roles], permissions: [...u.permissions] }));
const mockIamSessions: IamUserSession[] = mockIamSessionsSeed.map((s) => ({ ...s }));
const mockIdentityAuditLogs: IdentityAuditLog[] = mockIdentityAuditLogsSeed.map((a) => ({ ...a }));

const base = env.VITE_API_BASE_URL;

type PageParams = { page: number; size: number };

function readPageParams(url: URL): PageParams {
  const page = Number(url.searchParams.get('page') ?? '0');
  const size = Number(url.searchParams.get('size') ?? '100');
  return {
    page: Number.isFinite(page) && page >= 0 ? page : 0,
    size: Number.isFinite(size) && size > 0 ? size : 100,
  };
}

function paginate<T>(items: T[], { page, size }: PageParams) {
  const start = page * size;
  return {
    items: items.slice(start, start + size),
    page,
    pageSize: size,
    total: items.length,
  };
}

type IdempotencyEntry = { fingerprint: string; id: string };
const scheduleIdempotency = new Map<string, IdempotencyEntry>();
const leaveIdempotency = new Map<string, IdempotencyEntry>();

function overlaps(
  candidate: { startsAt: string; endsAt: string },
  existing: { startsAt: string; endsAt: string },
): boolean {
  return candidate.startsAt < existing.endsAt && candidate.endsAt > existing.startsAt;
}

function resolveUserFromToken(authHeader: string | null) {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length);
  if (token.startsWith('mock-access:')) {
    const email = token.slice('mock-access:'.length);
    return mockUsersByEmail[email] ?? mockCurrentUser;
  }
  return mockCurrentUser;
}

function requireSelfOrStaffPatient(authHeader: string | null, patientId: string) {
  const user = resolveUserFromToken(authHeader);
  if (!user) {
    return {
      error: HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    };
  }
  if (user.roles.includes('PATIENT') && user.patientId !== patientId) {
    return {
      error: HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền truy cập hồ sơ bệnh nhân khác.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    };
  }
  if (user.roles.includes('RECEPTIONIST') && user.branchId) {
    const profile = mockPatientProfiles.find((p) => p.id === patientId);
    if (profile?.branchId && profile.branchId !== user.branchId) {
      return {
        error: HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Hồ sơ ngoài phạm vi cơ sở được phân công.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      };
    }
  }
  return { user };
}

function canAccessAppointment(user: CurrentUser, apt: Appointment): boolean {
  if (user.roles.includes('ADMIN')) return true;
  if (user.roles.includes('RECEPTIONIST')) return apt.branchId === user.branchId;
  if (user.roles.includes('DOCTOR')) return apt.doctorId === user.doctorId;
  return apt.patientId === user.patientId;
}

const mockSlotReservations: SlotReservation[] = [];
const mockIdempotencyCache = new Map<
  string,
  Appointment | SlotReservation | PatientProfile | CheckIn | WalkInTicket
>();

const GRACE_MINUTES = 15;

function localDateOf(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function appointmentStart(appointment: Appointment): Date {
  return new Date(`${appointment.scheduledDate}T${appointment.startTime}:00`);
}

function minutesLate(appointment: Appointment): number {
  return Math.floor((Date.now() - appointmentStart(appointment).getTime()) / 60_000);
}

function nextQueueNumber(): number {
  return (
    mockQueueTickets.reduce((max, ticket) => Math.max(max, ticket.ticketNumber), 0) + 1
  );
}

function compareQueueTickets(a: QueueTicket, b: QueueTicket): number {
  const byPriority = (b.priorityScore ?? 0) - (a.priorityScore ?? 0);
  if (byPriority !== 0) return byPriority;
  const byCheckedIn =
    new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime();
  if (byCheckedIn !== 0) return byCheckedIn;
  return a.ticketNumber - b.ticketNumber;
}

/** Board dùng chung fixture bệnh nhân + snapshot hàng đợi của lễ tân. */
function allQueueTickets(): QueueTicket[] {
  return [...mockQueueTickets, ...mockQueueBoardTickets];
}

function findQueueTicket(queueTicketId: string): QueueTicket | undefined {
  return allQueueTickets().find((ticket) => ticket.queueTicketId === queueTicketId);
}

function canReceptionistTouchTicket(
  user: { roles: string[]; branchId?: string | null },
  ticket: QueueTicket,
): boolean {
  if (!user.roles.includes('RECEPTIONIST')) return true;
  return Boolean(user.branchId) && ticket.branchId === user.branchId;
}

function problemResponse(
  status: number,
  code: string,
  detail: string,
  errors?: { field: string; message: string }[],
) {
  return HttpResponse.json(
    { status, code, detail, ...(errors ? { errors } : {}) },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

function queueMutationAccessError(
  authHeader: string | null,
): { user: CurrentUser } | { response: ReturnType<typeof problemResponse> } {
  const user = resolveUserFromToken(authHeader);
  if (!user) {
    return { response: problemResponse(401, 'UNAUTHORIZED', 'Chưa xác thực.') };
  }
  return { user };
}

function queueMutationTicket(
  user: CurrentUser,
  queueTicketId: string,
): { ticket: QueueTicket } | { response: ReturnType<typeof problemResponse> } {
  const ticket = findQueueTicket(queueTicketId);
  if (!ticket || !canReceptionistTouchTicket(user, ticket)) {
    return {
      response: problemResponse(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lượt khám.'),
    };
  }
  return { ticket };
}

function isWaitingTicket(ticket: QueueTicket): boolean {
  return ticket.status === 'WAITING' || ticket.status === 'LATE';
}

function queuePositionFor(doctorId: string | undefined, checkedInAt: string): number {
  const day = localDateOf(checkedInAt);
  return (
    mockQueueTickets.filter(
      (ticket) =>
        ticket.doctorId === doctorId &&
        (ticket.status === 'WAITING' || ticket.status === 'LATE') &&
        localDateOf(ticket.checkedInAt) === day,
    ).length + 1
  );
}

function listDatesInclusive(fromDate: string, toDate: string, limit = 7): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  while (cursor <= end && dates.length < limit) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function parseSlotId(slotId: string): { doctorId: string; date: string } | null {
  const match = /^slot-(.+)-(\d{4}-\d{2}-\d{2})-\d{4}$/.exec(slotId);
  if (!match?.[1] || !match[2]) return null;
  return { doctorId: match[1], date: match[2] };
}

function buildMockSlots(doctorId: string, date: string): SlotAvailabilityItem[] {
  const doc = mockDoctors.find((d) => d.id === doctorId) ?? mockDoctors[0]!;
  const branchId = doc.branchIds[0] ?? '20000000-0000-4000-8000-000000000001';
  const roomId = mockRooms.find((room) => room.branchId === branchId)?.roomId;
  return [
    {
      slotId: `slot-${doctorId}-${date}-0800`,
      doctorId,
      branchId,
      roomId,
      date,
      startTime: '08:00',
      endTime: '08:30',
      remaining: 2,
      status: 'AVAILABLE',
      priceVnd: 250000,
    },
    {
      slotId: `slot-${doctorId}-${date}-0830`,
      doctorId,
      branchId,
      roomId,
      date,
      startTime: '08:30',
      endTime: '09:00',
      remaining: 1,
      status: 'AVAILABLE',
      priceVnd: 250000,
    },
    {
      slotId: `slot-${doctorId}-${date}-0900`,
      doctorId,
      branchId,
      roomId,
      date,
      startTime: '09:00',
      endTime: '09:30',
      remaining: 0,
      status: 'BOOKED',
      priceVnd: 250000,
    },
  ];
}

function pageMeta(page: number, size: number, total: number) {
  return {
    page,
    size,
    totalElements: total,
    totalPages: size > 0 ? Math.ceil(total / size) : 0,
  };
}

/**
 * Serialize the UI-shaped mock appointment into the contract `Appointment` DTO.
 * Name/endTime fields are demo enrichment (tolerated extras), not contract fields.
 */
function toAppointmentDto(apt: Appointment): AppointmentDto {
  return {
    appointmentId: apt.id,
    appointmentCode:
      apt.appointmentCode ?? `APT-${apt.scheduledDate.replaceAll('-', '')}-${apt.id.slice(-4)}`,
    patientId: apt.patientId,
    doctorId: apt.doctorId,
    branchId: apt.branchId,
    roomId: apt.roomId ?? null,
    specialtyId: apt.specialtyId ?? null,
    slotId: apt.slotId ?? `slot-${apt.doctorId}-${apt.scheduledDate}-0000`,
    source: apt.source ?? 'ONLINE',
    status: apt.status,
    scheduledAt: ictDateTimeUtc(apt.scheduledDate, apt.startTime),
    queueTicketId: apt.queueTicketId ?? null,
    patientName: apt.patientName,
    doctorName: apt.doctorName,
    specialtyName: apt.specialtyName,
    branchName: apt.branchName,
    roomName: apt.roomName,
    endTime: apt.endTime,
    reason: apt.reason,
  };
}

function toAppointmentHistoryDto(entry: AppointmentHistoryEntry): AppointmentHistoryDto {
  return {
    historyId: entry.id,
    appointmentId: entry.appointmentId,
    actionCode: entry.eventType,
    fromStatus: entry.fromStatus,
    toStatus: entry.toStatus,
    reason: entry.reason,
    occurredAt: entry.occurredAt,
  };
}

/**
 * MSW handlers strictly for MUST/SHOULD endpoints.
 * OUT / deferred features (F004 forgot/reset password, F007, F008, F112) MUST NOT be mocked here.
 * F039 (confirmAppointment) and F098/F099/F101/F103/F104 statistics are implemented and mocked below.
 */
function catalogMockWriteError(request: Request, body: Record<string, unknown>, allowed: string[], item?: { updatedAt?: string }) {
  if (Object.keys(body).some((key) => !allowed.includes(key))) return problemResponse(422, 'VALIDATION_FAILED', 'Field không thuộc hợp đồng Provider.');
  if (item && body.status !== undefined && (typeof body.reason !== 'string' || !body.reason.trim())) return problemResponse(422, 'VALIDATION_FAILED', 'Cần lý do đổi trạng thái.');
  const expected = request.headers.get('X-Expected-Updated-At');
  if (new URL(request.url).pathname.startsWith('/api/v2/') && !expected) return problemResponse(400, 'PARAMETER_REQUIRED', 'Version header is required.');
  if (item && expected && expected !== (item.updatedAt ?? '2026-12-01T00:00:00.000Z')) return problemResponse(409, 'STALE_RESOURCE_VERSION', 'Bản ghi đã thay đổi.');
}

export const handlers = [
  http.post(`${base}/api/v1/auth/login`, async ({ request }) => {
    // Contract shape (Identity DTO): { usernameOrContact, password }.
    const body = (await request.json()) as { usernameOrContact?: string; password?: string };
    const email = (body.usernameOrContact ?? '').trim().toLowerCase();
    const password = body.password ?? '';

    if (password === 'wrong-password' || !mockUsersByEmail[email]) {
      return HttpResponse.json(
        {
          status: 401,
          code: 'INVALID_CREDENTIALS',
          detail: 'Email hoặc mật khẩu không đúng.',
          traceId: 'mock-trace-401',
        },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    return HttpResponse.json({
      data: makeMockTokensForEmail(email),
      requestId: 'mock-req-login',
    });
  }),

  http.post(`${base}/api/v1/auth/register`, async ({ request }) => {
    // Contract shape (Identity DTO): { username, firstName, lastName, email?, phone?, password }.
    const body = (await request.json()) as { email?: string };
    const email = (body.email ?? '').trim().toLowerCase();

    if (mockUsersByEmail[email]) {
      return HttpResponse.json(
        {
          status: 409,
          code: 'EMAIL_ALREADY_EXISTS',
          detail: 'Email đã được đăng ký.',
          traceId: 'mock-trace-409',
        },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    return HttpResponse.json(
      {
        data: makeMockTokensForEmail(email),
        requestId: 'mock-req-register',
      },
      { status: 201 },
    );
  }),

  http.post(`${base}/api/v1/auth/refresh`, async ({ request }) => {
    const body = (await request.json()) as RefreshRequest;
    const email = body.refreshToken.startsWith('mock-refresh:')
      ? body.refreshToken.slice('mock-refresh:'.length)
      : 'patient.demo@medibook.local';

    return HttpResponse.json({
      data: makeMockTokensForEmail(email),
      requestId: 'mock-req-refresh',
    });
  }),

  http.post(`${base}/api/v1/auth/logout`, () => {
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/auth/me`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({
      data: user,
      requestId: 'mock-req-me',
    });
  }),

  http.patch(`${base}/api/v1/auth/me/password`, () => {
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/provider/hospitals`, ({ request }) => {
    const url = new URL(request.url);
    const includeInactive = resolveUserFromToken(request.headers.get('authorization'))?.roles.includes('ADMIN') || url.searchParams.get('includeInactive') === 'true';
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockHospitals.filter(
      (h) =>
        (includeInactive || h.status === 'ACTIVE') &&
        (!keyword || h.name.toLowerCase().includes(keyword) || h.code.toLowerCase().includes(keyword)),
    );
    return HttpResponse.json(paginateCatalog(items.map(toHospitalDto), url));
  }),

  http.get(`${base}/api/v1/provider/hospitals/:hospitalId`, ({ params }) => {
    const item = mockHospitals.find((h) => h.id === params.hospitalId);
    if (!item) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy bệnh viện.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: toHospitalDto(item), requestId: 'mock-req-hospital' });
  }),

  http.post(`${base}/api/v1/provider/hospitals`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["hospitalCode","hospitalName","status","reason"], undefined);
    if (invalid) return invalid;
    const created = {
      ...(body.hospitalCode !== undefined ? { code: body.hospitalCode } : {}),
      ...(body.hospitalName !== undefined ? { name: body.hospitalName } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      id: generateUuid(), status: body.status ?? 'ACTIVE', updatedAt: new Date().toISOString(),
    } as Hospital;
    mockHospitals.push(created);
    return HttpResponse.json({ data: toHospitalDto(created) }, { status: 201 });
  }),

  http.patch(`${base}/api/:apiVersion/provider/hospitals/:hospitalId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockHospitals.find((h) => h.id === params.hospitalId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["hospitalCode","hospitalName","status","reason"], item);
    if (invalid) return invalid;
    Object.assign(item, {
      ...(body.hospitalCode !== undefined ? { code: body.hospitalCode } : {}),
      ...(body.hospitalName !== undefined ? { name: body.hospitalName } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      updatedAt: new Date(Math.max(Date.now(), Date.parse(item.updatedAt ?? '2026-12-01T00:00:00.000Z') + 1)).toISOString(),
    });
    return HttpResponse.json({ data: toHospitalDto(item) });
  }),

  http.get(`${base}/api/v1/provider/branches`, ({ request }) => {
    const url = new URL(request.url);
    const hospitalId = url.searchParams.get('hospitalId');
    const includeInactive = resolveUserFromToken(request.headers.get('authorization'))?.roles.includes('ADMIN') || url.searchParams.get('includeInactive') === 'true';
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const province = url.searchParams.get('province')?.toLowerCase();
    const district = url.searchParams.get('district')?.toLowerCase();
    const items = mockBranches.filter(
      (b) =>
        (includeInactive || b.status === 'ACTIVE') &&
        (!hospitalId || b.hospitalId === hospitalId) &&
        (!province || b.province?.toLowerCase() === province) &&
        (!district || b.district?.toLowerCase() === district) &&
        (!keyword ||
          b.name.toLowerCase().includes(keyword) ||
          b.code.toLowerCase().includes(keyword) ||
          b.address.toLowerCase().includes(keyword)),
    );
    return HttpResponse.json(paginateCatalog(items.map(toBranchDto), url));
  }),

  http.get(`${base}/api/v1/provider/branches/:branchId`, ({ params }) => {
    const item = mockBranches.find((b) => b.id === params.branchId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    return HttpResponse.json({ data: toBranchDto(item), requestId: 'mock-req-branch' });
  }),

  http.post(`${base}/api/v1/provider/branches`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["hospitalId","branchCode","branchName","addressLine","phone","status","reason"], undefined);
    if (invalid) return invalid;
    const created = {
      ...(body.hospitalId !== undefined ? { hospitalId: body.hospitalId } : {}),
      ...(body.branchCode !== undefined ? { code: body.branchCode } : {}),
      ...(body.branchName !== undefined ? { name: body.branchName } : {}),
      ...(body.addressLine !== undefined ? { address: body.addressLine } : {}),
      ...(body.phone !== undefined ? { phone: body.phone } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      id: generateUuid(), status: body.status ?? 'ACTIVE', updatedAt: new Date().toISOString(),
    } as Branch;
    mockBranches.push(created);
    return HttpResponse.json({ data: toBranchDto(created) }, { status: 201 });
  }),

  http.patch(`${base}/api/:apiVersion/provider/branches/:branchId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockBranches.find((b) => b.id === params.branchId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["hospitalId","branchCode","branchName","addressLine","phone","status","reason"], item);
    if (invalid) return invalid;
    Object.assign(item, {
      ...(body.hospitalId !== undefined ? { hospitalId: body.hospitalId } : {}),
      ...(body.branchCode !== undefined ? { code: body.branchCode } : {}),
      ...(body.branchName !== undefined ? { name: body.branchName } : {}),
      ...(body.addressLine !== undefined ? { address: body.addressLine } : {}),
      ...(body.phone !== undefined ? { phone: body.phone } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      updatedAt: new Date(Math.max(Date.now(), Date.parse(item.updatedAt ?? '2026-12-01T00:00:00.000Z') + 1)).toISOString(),
    });
    return HttpResponse.json({ data: toBranchDto(item) });
  }),

  http.get(`${base}/api/v1/provider/specialties`, ({ request }) => {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const includeInactive = status === 'INACTIVE' || url.searchParams.get('includeInactive') === 'true';
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockSpecialties.filter(
      (s) =>
        (includeInactive || s.status === 'ACTIVE') &&
        (!status || s.status === status) &&
        (!keyword ||
          s.name.toLowerCase().includes(keyword) ||
          s.code.toLowerCase().includes(keyword) ||
          (s.description ?? '').toLowerCase().includes(keyword)),
    );
    return HttpResponse.json(paginateCatalog(items.map(toSpecialtyDto), url));
  }),

  http.post(`${base}/api/v1/provider/specialties`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["specialtyCode","specialtyName","description","status","reason"], undefined);
    if (invalid) return invalid;
    const created = {
      ...(body.specialtyCode !== undefined ? { code: body.specialtyCode } : {}),
      ...(body.specialtyName !== undefined ? { name: body.specialtyName } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      id: generateUuid(), status: body.status ?? 'ACTIVE', updatedAt: new Date().toISOString(),
    } as Specialty;
    mockSpecialties.push(created);
    return HttpResponse.json({ data: toSpecialtyDto(created) }, { status: 201 });
  }),

  http.patch(`${base}/api/:apiVersion/provider/specialties/:specialtyId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockSpecialties.find((s) => s.id === params.specialtyId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["specialtyCode","specialtyName","description","status","reason"], item);
    if (invalid) return invalid;
    Object.assign(item, {
      ...(body.specialtyCode !== undefined ? { code: body.specialtyCode } : {}),
      ...(body.specialtyName !== undefined ? { name: body.specialtyName } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      updatedAt: new Date(Math.max(Date.now(), Date.parse(item.updatedAt ?? '2026-12-01T00:00:00.000Z') + 1)).toISOString(),
    });
    return HttpResponse.json({ data: toSpecialtyDto(item) });
  }),

  http.get(`${base}/api/v1/provider/specialties/:specialtyId`, ({ params }) => {
    const item = mockSpecialties.find(
      (s) => s.id === params.specialtyId && s.status === 'ACTIVE',
    );
    if (!item) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy chuyên khoa.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: toSpecialtyDto(item), requestId: 'mock-req-specialty' });
  }),

  http.get(`${base}/api/v1/provider/doctors`, ({ request }) => {
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    const specialtyId = url.searchParams.get('specialtyId');
    const includeInactive = url.searchParams.get('includeInactive') === 'true';
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();

    const items = mockDoctors.filter(
      (d) =>
        (includeInactive || d.status === 'ACTIVE') &&
        (!branchId || d.branchIds.includes(branchId)) &&
        (!specialtyId || d.specialtyIds.includes(specialtyId)) &&
        (!keyword ||
          d.fullName.toLowerCase().includes(keyword) ||
          (d.title ?? '').toLowerCase().includes(keyword)),
    );
    return HttpResponse.json(paginateCatalog(items.map(toDoctorDto), url));
  }),

  http.post(`${base}/api/v1/provider/doctors`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Partial<Doctor> & {
      displayName?: string;
      firstName?: string;
      lastName?: string;
      academicTitle?: string;
      biography?: string;
      workStatus?: Doctor['status'];
      doctorCode?: string;
    };
    const created: Doctor = {
      ...body,
      id: `doc-${Date.now()}`,
      userId: body.userId ?? null,
      fullName:
        body.fullName ??
        body.displayName ??
        [body.lastName, body.firstName].filter(Boolean).join(' ') ??
        '',
      title: body.title ?? body.academicTitle,
      bio: body.bio ?? body.biography,
      specialtyIds: body.specialtyIds ?? [],
      branchIds: body.branchIds ?? [],
      status: body.status ?? body.workStatus ?? 'ACTIVE',
      operationalStatus: body.operationalStatus ?? 'AVAILABLE',
    };
    mockDoctors.push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-doc-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/provider/doctors/:doctorId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockDoctors.find((d) => d.id === params.doctorId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<Doctor> & {
      displayName?: string;
      academicTitle?: string;
      biography?: string;
      workStatus?: Doctor['status'];
    };
    if (body.fullName === undefined && body.displayName !== undefined) item.fullName = body.displayName;
    if (body.title === undefined && body.academicTitle !== undefined) item.title = body.academicTitle;
    if (body.bio === undefined && body.biography !== undefined) item.bio = body.biography;
    if (body.status === undefined && body.workStatus !== undefined) item.status = body.workStatus;
    Object.assign(item, body);
    return HttpResponse.json({ data: item, requestId: 'mock-req-doc-patch' });
  }),

  http.get(`${base}/api/v1/provider/doctors/:doctorId`, ({ params }) => {
    const item = mockDoctors.find(
      (d) => d.id === params.doctorId && d.status === 'ACTIVE',
    );
    if (!item) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy bác sĩ.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: toDoctorDto(item), requestId: 'mock-req-doctor' });
  }),

  http.get(`${base}/api/v1/provider/doctors/:doctorId/specialties`, ({ request, params }) => {
    const items = mockDoctorSpecialties.filter((item) => item.doctorId === params.doctorId);
    return HttpResponse.json(
      paginateCatalog(items.map(toDoctorSpecialtyDto), new URL(request.url)),
    );
  }),

  http.put(`${base}/api/v1/provider/doctors/:doctorId/specialties`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const doc = mockDoctors.find((d) => d.id === params.doctorId);
    if (!doc) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as { specialtyIds: string[] };
    doc.specialtyIds = [...body.specialtyIds];
    const items = body.specialtyIds.map((specialtyId, index) => {
      const spec = mockSpecialties.find((s) => s.id === specialtyId);
      return {
        doctorId: doc.id,
        specialtyId,
        specialtyCode: spec?.code ?? specialtyId,
        specialtyName: spec?.name ?? specialtyId,
        isPrimary: index === 0,
      };
    });
    return HttpResponse.json({ items, page: 1, pageSize: 100, total: items.length });
  }),

  http.get(`${base}/api/v1/provider/rooms`, ({ request }) => {
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    const includeInactive = resolveUserFromToken(request.headers.get('authorization'))?.roles.includes('ADMIN') || url.searchParams.get('includeInactive') === 'true';
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockRooms.filter(
      (room) =>
        (includeInactive || room.status === 'ACTIVE') &&
        (!branchId || room.branchId === branchId) &&
        (!keyword ||
          room.roomName.toLowerCase().includes(keyword) ||
          room.roomCode.toLowerCase().includes(keyword)),
    );
    return HttpResponse.json(paginateCatalog(items.map(toRoomDto), url));
  }),

  http.post(`${base}/api/v1/provider/rooms`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["branchId","roomCode","roomName","floorLabel","roomType","status","reason"], undefined);
    if (invalid) return invalid;
    const created = {
      ...(body.branchId !== undefined ? { branchId: body.branchId } : {}),
      ...(body.roomCode !== undefined ? { roomCode: body.roomCode } : {}),
      ...(body.roomName !== undefined ? { roomName: body.roomName } : {}),
      ...(body.floorLabel !== undefined ? { floorLabel: body.floorLabel } : {}),
      ...(body.roomType !== undefined ? { roomType: body.roomType } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      roomId: generateUuid(), status: body.status ?? 'ACTIVE', updatedAt: new Date().toISOString(),
    } as Room;
    mockRooms.push(created);
    return HttpResponse.json({ data: toRoomDto(created) }, { status: 201 });
  }),

  http.patch(`${base}/api/:apiVersion/provider/rooms/:roomId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockRooms.find((r) => r.roomId === params.roomId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Record<string, unknown>;
    const invalid = catalogMockWriteError(request, body, ["branchId","roomCode","roomName","floorLabel","roomType","status","reason"], item);
    if (invalid) return invalid;
    Object.assign(item, {
      ...(body.branchId !== undefined ? { branchId: body.branchId } : {}),
      ...(body.roomCode !== undefined ? { roomCode: body.roomCode } : {}),
      ...(body.roomName !== undefined ? { roomName: body.roomName } : {}),
      ...(body.floorLabel !== undefined ? { floorLabel: body.floorLabel } : {}),
      ...(body.roomType !== undefined ? { roomType: body.roomType } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      updatedAt: new Date(Math.max(Date.now(), Date.parse(item.updatedAt ?? '2026-12-01T00:00:00.000Z') + 1)).toISOString(),
    });
    return HttpResponse.json({ data: toRoomDto(item) });
  }),

  http.get(`${base}/api/v1/admin/roles`, () => {
    const roleCodes = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const;
    const roles = roleCodes.map((roleCode, i) => ({
      roleId: `00000000-0000-4000-8000-00000000020${i + 1}`,
      roleCode,
      roleName: roleCode,
      description: '',
      isSystem: true,
      permissions: [
        ...new Set(
          Object.values(mockUsersByEmail)
            .filter((u) => u.roles.includes(roleCode))
            .flatMap((u) => u.permissions),
        ),
      ],
    }));
    return HttpResponse.json({
      data: roles,
      meta: { page: 0, size: roles.length, totalElements: roles.length, totalPages: 1 },
    });
  }),

  http.get(`${base}/api/v1/admin/roles`, () => {
    const roleCodes = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const;
    const roles = roleCodes.map((roleCode, i) => ({
      roleId: `00000000-0000-4000-8000-00000000020${i + 1}`,
      roleCode,
      roleName: roleCode,
      description: '',
      isSystem: true,
      permissions: [
        ...new Set(
          Object.values(mockUsersByEmail)
            .filter((u) => u.roles.includes(roleCode))
            .flatMap((u) => u.permissions),
        ),
      ],
    }));
    return HttpResponse.json({
      data: roles,
      meta: { page: 0, size: roles.length, totalElements: roles.length, totalPages: 1 },
    });
  }),

  http.get(`${base}/api/v1/provider/doctor-assignments`, ({ request }) => {
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId');
    const branchId = url.searchParams.get('branchId');
    const items = mockDoctorAssignments.filter(
      (a) => (!doctorId || a.doctorId === doctorId) && (!branchId || a.branchId === branchId),
    );
    return HttpResponse.json({ items, page: 1, pageSize: 100, total: items.length });
  }),

  http.post(`${base}/api/v1/provider/doctor-assignments`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Omit<DoctorAssignment, 'id' | 'status'>;
    const room = mockRooms.find((r) => r.roomId === body.roomId);
    if (!room || room.branchId !== body.branchId) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'CROSS_BRANCH_ASSIGNMENT',
          detail: 'Phòng khám không thuộc cơ sở đã chọn; không được gán chéo cơ sở.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const created: DoctorAssignment = {
      ...body,
      id: `assign-${Date.now()}`,
      status: 'ACTIVE',
    };
    mockDoctorAssignments.push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-assign-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/provider/doctor-assignments/:doctorAssignmentId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockDoctorAssignments.find((a) => a.id === params.doctorAssignmentId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<DoctorAssignment>;
    Object.assign(item, body);
    return HttpResponse.json({ data: item, requestId: 'mock-req-assign-patch' });
  }),

  http.delete(`${base}/api/v1/provider/doctor-assignments/:doctorAssignmentId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const idx = mockDoctorAssignments.findIndex((a) => a.id === params.doctorAssignmentId);
    if (idx === -1) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    mockDoctorAssignments.splice(idx, 1);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/doctors/:doctorId/operational-status`, ({ params }) => {
    const status = mockDoctorStatuses[String(params.doctorId)];
    if (!status) {
      return HttpResponse.json(
        {
          status: 404,
          code: 'RESOURCE_NOT_FOUND',
          detail: 'Trạng thái vận hành chưa được khởi tạo.',
        },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: status, requestId: 'mock-req-doctor-status' });
  }),

  http.get(`${base}/api/v1/provider/doctor-schedules`, ({ request }) => {
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId') ?? '';
    const branchId = url.searchParams.get('branchId');
    const status = url.searchParams.get('status');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const authHeader = request.headers.get('authorization');

    // Public (DoctorDetailPage) chỉ thấy lịch đã phát hành.
    if (!authHeader) {
      const items = buildMockDoctorSchedules(doctorId).filter(
        (schedule) =>
          (!branchId || schedule.branchId === branchId) &&
          (!status || schedule.status === status) &&
          (!from || schedule.startsAt >= from) &&
          (!to || schedule.endsAt <= to),
      );
      return HttpResponse.json(paginateCatalog(items, url));
    }

    const items = getMockSchedules().filter(
      (schedule) =>
        (!doctorId || schedule.doctorId === doctorId) &&
        (!branchId || schedule.branchId === branchId) &&
        (!status || schedule.status === status) &&
        (!from || schedule.endsAt >= from) &&
        (!to || schedule.startsAt <= to),
    );
    return HttpResponse.json(paginate(items, readPageParams(url)));
  }),

  http.get(`${base}/api/v1/provider/doctor-schedules/:scheduleId`, ({ params }) => {
    const item = getMockSchedules().find((schedule) => schedule.scheduleId === params.scheduleId);
    if (!item) {
      return problemResponse(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lịch làm việc.');
    }
    return HttpResponse.json({ data: item });
  }),

  http.post(`${base}/api/v1/provider/doctor-schedules`, async ({ request }) => {
    const body = (await request.json()) as CreateDoctorScheduleRequest;
    if (
      !body.doctorId ||
      !body.specialtyId ||
      !body.branchId ||
      !body.startsAt ||
      !body.endsAt ||
      body.startsAt >= body.endsAt
    ) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Thông tin lịch làm việc chưa hợp lệ.');
    }

    const key = request.headers.get('idempotency-key');
    const fingerprint = JSON.stringify(body);
    if (key) {
      const existing = scheduleIdempotency.get(key);
      if (existing) {
        if (existing.fingerprint !== fingerprint) {
          return problemResponse(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            'Idempotency-Key đã dùng với dữ liệu khác.',
          );
        }
        const replay = getMockSchedules().find((item) => item.scheduleId === existing.id);
        if (replay) return HttpResponse.json({ data: replay }, { status: 201 });
      }
    }

    const conflict = getMockSchedules().some(
      (schedule) =>
        schedule.doctorId === body.doctorId &&
        schedule.status !== 'CANCELLED' &&
        overlaps(body, schedule),
    );
    if (conflict) {
      return problemResponse(409, 'CONFLICT', 'Lịch bị trùng giờ với ca khác của bác sĩ.');
    }

    const created: DoctorSchedule = {
      scheduleId: generateUuid(),
      doctorId: body.doctorId,
      specialtyId: body.specialtyId,
      branchId: body.branchId,
      roomId: body.roomId,
      shiftId: body.shiftId,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      status: body.status ?? 'DRAFT',
      scheduleVersion: 1,
    };
    getMockSchedules().push(created);
    if (key) scheduleIdempotency.set(key, { fingerprint, id: created.scheduleId });
    return HttpResponse.json({ data: created, requestId: 'mock-req-schedule-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/:apiVersion/provider/doctor-schedules/:scheduleId`, async ({ params, request }) => {
    const item = getMockSchedules().find((schedule) => schedule.scheduleId === params.scheduleId);
    if (!item) {
      return problemResponse(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lịch làm việc.');
    }
    const expected = request.headers.get('X-Expected-Schedule-Version');
    if (new URL(request.url).pathname.startsWith('/api/v2/') && !expected) return problemResponse(400, 'PARAMETER_REQUIRED', 'Version header is required.');
    if (expected && Number(expected) !== item.scheduleVersion) return problemResponse(409, 'STALE_RESOURCE_VERSION', 'Lịch đã thay đổi.');
    const patch = (await request.json()) as PatchDoctorScheduleRequest;
    const nextStartsAt = patch.startsAt ?? item.startsAt;
    const nextEndsAt = patch.endsAt ?? item.endsAt;
    if (nextStartsAt >= nextEndsAt) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Thời gian lịch làm việc chưa hợp lệ.');
    }
    Object.assign(item, patch);
    item.scheduleVersion = (item.scheduleVersion ?? 1) + 1;
    return HttpResponse.json({ data: item });
  }),

  http.post(`${base}/api/:apiVersion/provider/doctor-schedules/:scheduleId/publish`, ({ params, request }) => {
    const item = getMockSchedules().find((schedule) => schedule.scheduleId === params.scheduleId);
    if (!item) {
      return problemResponse(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lịch làm việc.');
    }
    const expected = request.headers.get('X-Expected-Schedule-Version');
    if (new URL(request.url).pathname.startsWith('/api/v2/') && !expected) return problemResponse(400, 'PARAMETER_REQUIRED', 'Version header is required.');
    if (expected && Number(expected) !== item.scheduleVersion) return problemResponse(409, 'STALE_RESOURCE_VERSION', 'Lịch đã thay đổi.');
    item.status = 'PUBLISHED';
    item.publishedAt = new Date().toISOString();
    item.scheduleVersion = (item.scheduleVersion ?? 1) + 1;
    return HttpResponse.json({ data: item });
  }),

  http.post(`${base}/api/:apiVersion/provider/doctor-schedules/:scheduleId/cancel`, async ({ params, request }) => {
    const item = getMockSchedules().find((schedule) => schedule.scheduleId === params.scheduleId);
    if (!item) {
      return problemResponse(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lịch làm việc.');
    }
    const expected = request.headers.get('X-Expected-Schedule-Version');
    if (new URL(request.url).pathname.startsWith('/api/v2/') && !expected) return problemResponse(400, 'PARAMETER_REQUIRED', 'Version header is required.');
    if (expected && Number(expected) !== item.scheduleVersion) return problemResponse(409, 'STALE_RESOURCE_VERSION', 'Lịch đã thay đổi.');
    const body = (await request.json()) as { reason?: string };
    if ((body.reason ?? '').trim().length < 3) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Lý do huỷ là bắt buộc.');
    }
    item.status = 'CANCELLED';
    item.scheduleVersion = (item.scheduleVersion ?? 1) + 1;
    return HttpResponse.json({ data: item });
  }),

  http.get(`${base}/api/v1/provider/doctor-leaves`, ({ request }) => {
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId');
    const status = url.searchParams.get('status');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const items = getMockLeaves().filter(
      (leave) =>
        (!doctorId || leave.doctorId === doctorId) &&
        (!status || leave.status === status) &&
        (!from || leave.endsAt >= from) &&
        (!to || leave.startsAt <= to),
    );
    return HttpResponse.json(paginate(items, readPageParams(url)));
  }),

  http.post(`${base}/api/v1/provider/doctor-leaves`, async ({ request }) => {
    const body = (await request.json()) as CreateDoctorLeaveRequest;
    if (!body.doctorId || !body.startsAt || !body.endsAt || body.startsAt >= body.endsAt) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Khoảng nghỉ chưa hợp lệ.');
    }

    const key = request.headers.get('idempotency-key');
    const fingerprint = JSON.stringify(body);
    if (key) {
      const existing = leaveIdempotency.get(key);
      if (existing) {
        if (existing.fingerprint !== fingerprint) {
          return problemResponse(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            'Idempotency-Key đã dùng với dữ liệu khác.',
          );
        }
        const replay = getMockLeaves().find((leave) => leave.leaveId === existing.id);
        if (replay) return HttpResponse.json({ data: replay }, { status: 201 });
      }
    }

    const created: DoctorLeave = {
      leaveId: generateUuid(),
      doctorId: body.doctorId,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      reason: body.reason,
      status: 'PENDING',
    };
    getMockLeaves().push(created);
    if (key) leaveIdempotency.set(key, { fingerprint, id: created.leaveId });
    return HttpResponse.json({ data: created, requestId: 'mock-req-leave-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/provider/doctor-leaves/:leaveId`, async ({ params, request }) => {
    const item = getMockLeaves().find((leave) => leave.leaveId === params.leaveId);
    if (!item) {
      return problemResponse(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy yêu cầu nghỉ.');
    }
    const patch = (await request.json()) as PatchDoctorLeaveRequest;
    Object.assign(item, patch);
    return HttpResponse.json({ data: item });
  }),

  http.post(`${base}/api/v1/provider/doctor-leaves/:leaveId/decision`, async ({ params, request }) => {
    const item = getMockLeaves().find((leave) => leave.leaveId === params.leaveId);
    if (!item) {
      return problemResponse(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy yêu cầu nghỉ.');
    }
    const body = (await request.json()) as LeaveDecisionRequest;
    if (body.decision !== 'APPROVED' && body.decision !== 'REJECTED') {
      return problemResponse(422, 'VALIDATION_ERROR', 'Quyết định duyệt nghỉ chưa hợp lệ.');
    }
    const reviewer = resolveUserFromToken(request.headers.get('authorization'));
    item.status = body.decision;
    item.reviewedAt = new Date().toISOString();
    if (reviewer) item.reviewedByUserId = reviewer.id;
    return HttpResponse.json({ data: item });
  }),

  http.get(`${base}/api/v1/provider/work-shifts`, ({ request }) => {
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    const status = url.searchParams.get('status');
    const items: WorkShift[] = getMockWorkShifts().filter(
      (shift) => (!branchId || shift.branchId === branchId) && (!status || shift.status === status),
    );
    return HttpResponse.json(paginate(items, readPageParams(url)));
  }),

  http.post(`${base}/api/v1/provider/work-shifts`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as {
      branchId: string;
      shiftCode: string;
      shiftName: string;
      startsAtTime: string;
      endsAtTime: string;
      slotDurationMinutes?: number;
    };
    const created: WorkShift = {
      shiftId: `shift-${Date.now()}`,
      branchId: body.branchId,
      shiftCode: body.shiftCode.trim(),
      shiftName: body.shiftName.trim(),
      startsAtTime: body.startsAtTime,
      endsAtTime: body.endsAtTime,
      slotDurationMinutes: body.slotDurationMinutes ?? 20,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    getMockWorkShifts().push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-shift-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/provider/work-shifts/:workShiftId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = getMockWorkShifts().find((s) => s.shiftId === params.workShiftId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<WorkShift>;
    Object.assign(item, body);
    return HttpResponse.json({ data: item, requestId: 'mock-req-shift-patch' });
  }),

  http.get(`${base}/api/v1/provider/holidays`, ({ request }) => {
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    const items: Holiday[] = getMockHolidays().filter(
      (h) => !branchId || !h.branchId || h.branchId === branchId,
    );
    return HttpResponse.json(paginate(items, readPageParams(url)));
  }),

  http.post(`${base}/api/v1/provider/holidays`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as {
      branchId?: string | null;
      holidayDate: string;
      name?: string;
      holidayName?: string;
      description?: string;
    };
    const created: Holiday = {
      holidayId: `hol-${Date.now()}`,
      branchId: body.branchId ?? null,
      holidayDate: body.holidayDate,
      name: (body.name ?? body.holidayName ?? '').trim(),
      description: body.description?.trim(),
      status: 'ACTIVE',
    };
    getMockHolidays().push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-holiday-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/provider/holidays/:holidayId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = getMockHolidays().find((h) => h.holidayId === params.holidayId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<Holiday> & { holidayName?: string };
    if (body.name === undefined && body.holidayName !== undefined) item.name = body.holidayName;
    Object.assign(item, body);
    return HttpResponse.json({ data: item, requestId: 'mock-req-holiday-patch' });
  }),

  http.delete(`${base}/api/v1/provider/holidays/:holidayId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const list = getMockHolidays();
    const idx = list.findIndex((h) => h.holidayId === params.holidayId);
    if (idx === -1) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    list.splice(idx, 1);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/provider/medical-services`, ({ request }) => {
    const url = new URL(request.url);
    const specialtyId = url.searchParams.get('specialtyId');
    const branchId = url.searchParams.get('branchId');
    if (branchId && !mockBranches.some((branch) => branch.id === branchId && branch.status === 'ACTIVE')) {
      return HttpResponse.json(paginateCatalog([], url));
    }
    const includeInactive = url.searchParams.get('includeInactive') === 'true';
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockMedicalServices.filter(
      (m) =>
        (includeInactive || m.status === 'ACTIVE') &&
        (!specialtyId || m.specialtyId === specialtyId) &&
        (!keyword || m.name.toLowerCase().includes(keyword) || m.code.toLowerCase().includes(keyword)),
    );
    return HttpResponse.json(paginateCatalog(items.map(toMedicalServiceDto), url));
  }),

  http.post(`${base}/api/v1/provider/medical-services`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Partial<MedicalService> & {
      serviceCode?: string;
      serviceName?: string;
      serviceType?: string;
      defaultDurationMinutes?: number;
    };
    const created: MedicalService = {
      ...body,
      id: `svc-${Date.now()}`,
      code: body.code ?? body.serviceCode ?? '',
      name: body.name ?? body.serviceName ?? '',
      specialtyId: body.specialtyId ?? '',
      durationMinutes: body.durationMinutes ?? body.defaultDurationMinutes ?? 20,
      priceVnd: body.priceVnd ?? 0,
      status: body.status ?? 'ACTIVE',
    };
    mockMedicalServices.push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-svc-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/provider/medical-services/:medicalServiceId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockMedicalServices.find((m) => m.id === params.medicalServiceId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<MedicalService> & {
      serviceCode?: string;
      serviceName?: string;
      serviceType?: string;
      defaultDurationMinutes?: number;
    };
    if (body.code === undefined && body.serviceCode !== undefined) item.code = body.serviceCode;
    if (body.name === undefined && body.serviceName !== undefined) item.name = body.serviceName;
    if (body.durationMinutes === undefined && body.defaultDurationMinutes !== undefined) {
      item.durationMinutes = body.defaultDurationMinutes;
    }
    Object.assign(item, body);
    return HttpResponse.json({ data: item, requestId: 'mock-req-svc-patch' });
  }),

  http.get(`${base}/api/v1/provider/service-prices`, ({ request }) => {
    const url = new URL(request.url);
    const medicalServiceId = url.searchParams.get('medicalServiceId');
    const items = mockServicePrices
      .filter((p) => !medicalServiceId || p.medicalServiceId === medicalServiceId)
      .sort((a, b) => b.version - a.version);
    return HttpResponse.json({ items, page: 1, pageSize: 100, total: items.length });
  }),

  http.post(`${base}/api/v1/provider/service-prices`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as {
      medicalServiceId: string;
      priceVnd?: number;
      amount?: number;
      effectiveFrom: string;
    };
    const existing = mockServicePrices.filter((p) => p.medicalServiceId === body.medicalServiceId);
    for (const prev of existing) {
      if (prev.status === 'ACTIVE') {
        prev.status = 'ARCHIVED';
        prev.effectiveTo = body.effectiveFrom;
      }
    }
    const nextVersion = existing.reduce((max, p) => Math.max(max, p.version), 0) + 1;
    const created: ServicePrice = {
      id: `price-${Date.now()}`,
      medicalServiceId: body.medicalServiceId,
      version: nextVersion,
      priceVnd: body.priceVnd ?? body.amount ?? 0,
      effectiveFrom: body.effectiveFrom,
      effectiveTo: null,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    mockServicePrices.push(created);
    const svc = mockMedicalServices.find((m) => m.id === body.medicalServiceId);
    if (svc) svc.priceVnd = created.priceVnd;
    return HttpResponse.json({ data: created, requestId: 'mock-req-price-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/provider/service-prices/:servicePriceId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('provider.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const item = mockServicePrices.find((p) => p.id === params.servicePriceId);
    if (!item) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<ServicePrice>;
    if (body.priceVnd !== undefined && body.priceVnd !== item.priceVnd) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'RETROSPECTIVE_PRICE_EDIT_FORBIDDEN',
          detail: 'Không thể sửa giá đã áp dụng; hãy tạo phiên bản giá mới.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (body.status !== undefined) item.status = body.status;
    if (body.effectiveTo !== undefined) item.effectiveTo = body.effectiveTo;
    return HttpResponse.json({ data: item, requestId: 'mock-req-price-patch' });
  }),

  http.get(`${base}/api/v1/provider/resources/availability`, ({ request }) => {
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId');
    const branchId = url.searchParams.get('branchId');
    const fromDate = url.searchParams.get('fromDate');
    const toDate = url.searchParams.get('toDate');
    const items = mockProviderAvailability.filter(
      (slot) =>
        (!doctorId || slot.doctorId === doctorId) &&
        (!branchId || slot.branchId === branchId) &&
        (!fromDate || slot.date >= fromDate) &&
        (!toDate || slot.date <= toDate),
    );
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 50,
      total: items.length,
    });
  }),

  http.get(env.VITE_SSE_URL, ({ request }) => {
    const auth = request.headers.get('authorization');
    if (!auth?.startsWith('Bearer ')) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': ping\n\n'));
      },
      cancel() {
        // Stream aborted by client on unmount/logout
      },
    });

    return new HttpResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  }),

  http.get(`${base}/api/v1/patients`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.roles.some((r) => r === 'RECEPTIONIST' || r === 'DOCTOR' || r === 'ADMIN')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền tra cứu danh sách bệnh nhân.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const q = (url.searchParams.get('keyword') ?? url.searchParams.get('q') ?? '').trim().toLowerCase();
    const page = Math.max(0, Number(url.searchParams.get('page') ?? '0'));
    const size = Math.max(1, Number(url.searchParams.get('size') ?? url.searchParams.get('pageSize') ?? '20'));
    let items = mockPatientProfiles.slice();
    if (user.roles.includes('RECEPTIONIST') && user.branchId) {
      items = items.filter((p) => !p.branchId || p.branchId === user.branchId);
    }
    if (q) {
      items = items.filter(
        (p) =>
          p.fullName.toLowerCase().includes(q) ||
          p.patientCode.toLowerCase().includes(q) ||
          (p.phone ?? '').toLowerCase().includes(q),
      );
    }
    const sliced = items.slice(page * size, (page + 1) * size).map((p) => {
      const parts = p.fullName.trim().split(/\s+/);
      return {
        patientId: p.id,
        patientCode: p.patientCode,
        userId: p.userId ?? null,
        firstName: parts[parts.length - 1] ?? '',
        middleName: parts.length > 2 ? parts.slice(1, -1).join(' ') : null,
        lastName: parts[0] ?? '',
        dateOfBirth: p.dateOfBirth ?? null,
        gender: p.gender ?? 'OTHER',
        profileStatus: p.status ?? 'ACTIVE',
        phone: p.phone,
        address: p.address,
        branchId: p.branchId,
      };
    });
    return HttpResponse.json({
      data: sliced,
      meta: pageMeta(page, size, items.length),
      requestId: 'mock-req-patients-list',
    });
  }),

  http.post(`${base}/api/v1/patients`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.roles.some((r) => r === 'RECEPTIONIST' || r === 'ADMIN')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền tạo hồ sơ bệnh nhân.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const idempKey = request.headers.get('idempotency-key');
    if (idempKey && mockIdempotencyCache.has(`patient:${idempKey}`)) {
      const existing = mockIdempotencyCache.get(`patient:${idempKey}`) as PatientProfile;
      return HttpResponse.json({ data: existing, requestId: 'mock-req-patient-create-idemp' }, { status: 201 });
    }

    const body = (await request.json()) as CreatePatientRequest & {
      firstName?: string;
      middleName?: string | null;
      lastName?: string;
    };
    const fullName =
      body.fullName?.trim() ||
      [body.lastName, body.middleName, body.firstName].filter(Boolean).join(' ').trim();
    if (!fullName || !body.dateOfBirth?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Vui lòng nhập đầy đủ họ tên và ngày sinh.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const branchId = user.branchId ?? body.branchId ?? '20000000-0000-4000-8000-000000000001';
    const nextNum = mockPatientProfiles.length + 105;
    const created: PatientProfile = {
      id: `00000000-0000-4000-8000-000000000${nextNum}`,
      userId: null,
      branchId,
      patientCode: `PAT-000${nextNum}`,
      fullName,
      dateOfBirth: body.dateOfBirth,
      gender: body.gender ?? 'OTHER',
      phone: body.phone?.trim() || undefined,
      address: body.address?.trim() || undefined,
      status: 'ACTIVE',
    };
    mockPatientProfiles.unshift(created);
    if (idempKey) {
      mockIdempotencyCache.set(`patient:${idempKey}`, created);
    }
    const parts = fullName.split(/\s+/);
    return HttpResponse.json(
      {
        data: {
          patientId: created.id,
          patientCode: created.patientCode,
          userId: created.userId,
          firstName: body.firstName ?? parts[parts.length - 1] ?? '',
          middleName: body.middleName ?? (parts.length > 2 ? parts.slice(1, -1).join(' ') : null),
          lastName: body.lastName ?? parts[0] ?? '',
          dateOfBirth: created.dateOfBirth,
          gender: created.gender,
          profileStatus: 'ACTIVE',
        },
        requestId: 'mock-req-patient-create',
      },
      { status: 201 },
    );
  }),

  http.get(`${base}/api/v1/patients/me`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const profile = mockPatientProfiles.find(
      (p) => p.userId === user.id || p.id === user.patientId,
    );
    if (!profile) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy hồ sơ bệnh nhân.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: profile, requestId: 'mock-req-patient-me' });
  }),

  http.get(`${base}/api/v1/patients/:patientId`, ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const profile = mockPatientProfiles.find((p) => p.id === patientId);
    if (!profile) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy bệnh nhân.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: profile, requestId: 'mock-req-patient-get' });
  }),

  http.patch(`${base}/api/v1/patients/:patientId`, async ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const body = (await request.json()) as UpdatePatientRequest & {
      firstName?: string;
      middleName?: string | null;
      lastName?: string;
    };
    const profile = mockPatientProfiles.find((p) => p.id === patientId);
    if (!profile) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy bệnh nhân.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const nextFullName =
      body.fullName !== undefined
        ? body.fullName
        : body.firstName !== undefined || body.lastName !== undefined
          ? [body.lastName, body.middleName, body.firstName].filter(Boolean).join(' ')
          : undefined;
    if (nextFullName !== undefined && !nextFullName.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Họ tên không được để trống.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    Object.assign(profile, {
      ...body,
      ...(nextFullName !== undefined ? { fullName: nextFullName.trim() } : {}),
    });
    return HttpResponse.json({ data: profile, requestId: 'mock-req-patient-patch' });
  }),

  http.get(`${base}/api/v1/patients/:patientId/contacts`, ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const items = mockPatientContacts.filter((c) => c.patientId === patientId);
    return HttpResponse.json({
      data: items.map((c) => ({
        contactId: c.id,
        patientId: c.patientId,
        contactType: c.type,
        contactValue: c.value,
        isPrimary: c.isPrimary,
        isVerified: true,
      })),
      meta: pageMeta(0, 20, items.length),
      requestId: 'mock-req-contacts-list',
    });
  }),

  http.post(`${base}/api/v1/patients/:patientId/contacts`, async ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const body = (await request.json()) as Partial<UpsertPatientContactRequest> & {
      contactType?: 'PHONE' | 'EMAIL';
      contactValue?: string;
    };
    const contactType = body.contactType ?? body.type ?? 'PHONE';
    const contactValue = body.contactValue ?? body.value ?? '';
    const dup = mockPatientContacts.find(
      (c) => c.patientId === patientId && c.type === contactType && c.value === contactValue,
    );
    if (dup) {
      return HttpResponse.json(
        { status: 409, code: 'DUPLICATE_CONTACT', detail: 'Thông tin liên hệ đã tồn tại.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (body.isPrimary) {
      for (const c of mockPatientContacts) {
        if (c.patientId === patientId && c.type === contactType) c.isPrimary = false;
      }
    }
    const created = {
      id: `c-${Date.now()}`,
      patientId,
      type: contactType,
      value: contactValue,
      label: body.label,
      isPrimary: Boolean(body.isPrimary),
    };
    mockPatientContacts.push(created);
    const profile = mockPatientProfiles.find((p) => p.id === patientId);
    if (profile && contactType === 'PHONE' && (created.isPrimary || !profile.phone)) {
      profile.phone = contactValue;
    }
    return HttpResponse.json(
      {
        data: {
          contactId: created.id,
          patientId: created.patientId,
          contactType: created.type,
          contactValue: created.value,
          isPrimary: created.isPrimary,
          isVerified: false,
        },
        requestId: 'mock-req-contact-create',
      },
      { status: 201 },
    );
  }),

  http.patch(
    `${base}/api/v1/patients/:patientId/contacts/:contactId`,
    async ({ request, params }) => {
      const patientId = String(params.patientId);
      const contactId = String(params.contactId);
      const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
      if (guard.error) return guard.error;

      const body = (await request.json()) as Partial<UpsertPatientContactRequest> & {
        contactType?: 'PHONE' | 'EMAIL';
        contactValue?: string;
      };
      const target = mockPatientContacts.find(
        (c) => c.id === contactId && c.patientId === patientId,
      );
      if (!target) {
        return HttpResponse.json(
          { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy liên hệ.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (body.isPrimary) {
        for (const c of mockPatientContacts) {
          if (c.patientId === patientId && c.type === target.type) c.isPrimary = false;
        }
      }
      Object.assign(target, {
        ...(body.contactType !== undefined || body.type !== undefined
          ? { type: body.contactType ?? body.type }
          : {}),
        ...(body.contactValue !== undefined || body.value !== undefined
          ? { value: body.contactValue ?? body.value }
          : {}),
        ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
      });
      return HttpResponse.json({
        data: {
          contactId: target.id,
          patientId: target.patientId,
          contactType: target.type,
          contactValue: target.value,
          isPrimary: target.isPrimary,
          isVerified: true,
        },
        requestId: 'mock-req-contact-patch',
      });
    },
  ),

  http.delete(`${base}/api/v1/patients/:patientId/contacts/:contactId`, ({ request, params }) => {
    const patientId = String(params.patientId);
    const contactId = String(params.contactId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const idx = mockPatientContacts.findIndex(
      (c) => c.id === contactId && c.patientId === patientId,
    );
    if (idx >= 0) mockPatientContacts.splice(idx, 1);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/patients/:patientId/addresses`, ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const items = mockPatientAddresses.filter((a) => a.patientId === patientId);
    return HttpResponse.json({
      data: items.map((a) => ({
        addressId: a.id,
        patientId: a.patientId,
        addressType: 'HOME',
        addressLine: a.line1,
        ward: a.ward ?? null,
        district: a.district ?? null,
        province: a.city,
        country: 'Vietnam',
        isPrimary: a.isPrimary,
      })),
      meta: pageMeta(0, 20, items.length),
      requestId: 'mock-req-addresses-list',
    });
  }),

  http.post(`${base}/api/v1/patients/:patientId/addresses`, async ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const body = (await request.json()) as Partial<UpsertPatientAddressRequest> & {
      addressLine?: string;
      province?: string;
    };
    if (body.isPrimary) {
      for (const a of mockPatientAddresses) {
        if (a.patientId === patientId) a.isPrimary = false;
      }
    }
    const created = {
      id: `d-${Date.now()}`,
      patientId,
      line1: body.addressLine ?? body.line1 ?? '',
      ward: body.ward,
      district: body.district,
      city: body.province ?? body.city ?? '',
      isPrimary: Boolean(body.isPrimary),
    };
    mockPatientAddresses.push(created);
    return HttpResponse.json(
      {
        data: {
          addressId: created.id,
          patientId: created.patientId,
          addressType: 'HOME',
          addressLine: created.line1,
          ward: created.ward ?? null,
          district: created.district ?? null,
          province: created.city,
          country: 'Vietnam',
          isPrimary: created.isPrimary,
        },
        requestId: 'mock-req-address-create',
      },
      { status: 201 },
    );
  }),

  http.patch(
    `${base}/api/v1/patients/:patientId/addresses/:addressId`,
    async ({ request, params }) => {
      const patientId = String(params.patientId);
      const addressId = String(params.addressId);
      const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
      if (guard.error) return guard.error;

      const body = (await request.json()) as Partial<UpsertPatientAddressRequest> & {
        addressLine?: string;
        province?: string;
      };
      const target = mockPatientAddresses.find(
        (a) => a.id === addressId && a.patientId === patientId,
      );
      if (!target) {
        return HttpResponse.json(
          { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy địa chỉ.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (body.isPrimary) {
        for (const a of mockPatientAddresses) {
          if (a.patientId === patientId) a.isPrimary = false;
        }
      }
      Object.assign(target, {
        ...(body.addressLine !== undefined || body.line1 !== undefined
          ? { line1: body.addressLine ?? body.line1 }
          : {}),
        ...(body.ward !== undefined ? { ward: body.ward } : {}),
        ...(body.district !== undefined ? { district: body.district } : {}),
        ...(body.province !== undefined || body.city !== undefined
          ? { city: body.province ?? body.city }
          : {}),
        ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
      });
      return HttpResponse.json({
        data: {
          addressId: target.id,
          patientId: target.patientId,
          addressType: 'HOME',
          addressLine: target.line1,
          ward: target.ward ?? null,
          district: target.district ?? null,
          province: target.city,
          country: 'Vietnam',
          isPrimary: target.isPrimary,
        },
        requestId: 'mock-req-address-patch',
      });
    },
  ),

  http.delete(`${base}/api/v1/patients/:patientId/addresses/:addressId`, ({ request, params }) => {
    const patientId = String(params.patientId);
    const addressId = String(params.addressId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const idx = mockPatientAddresses.findIndex(
      (a) => a.id === addressId && a.patientId === patientId,
    );
    if (idx >= 0) mockPatientAddresses.splice(idx, 1);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/patients/:patientId/emergency-contacts`, ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const items = mockEmergencyContacts.filter((e) => e.patientId === patientId);
    return HttpResponse.json({
      data: items.map((e) => ({
        emergencyContactId: e.id,
        patientId: e.patientId,
        fullName: e.fullName,
        relationship: e.relationship,
        phone: e.phone,
      })),
      meta: pageMeta(0, 20, items.length),
      requestId: 'mock-req-emergency-list',
    });
  }),

  http.post(
    `${base}/api/v1/patients/:patientId/emergency-contacts`,
    async ({ request, params }) => {
      const patientId = String(params.patientId);
      const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
      if (guard.error) return guard.error;

      const body = (await request.json()) as UpsertEmergencyContactRequest;
      const created = {
        id: `e-${Date.now()}`,
        patientId,
        fullName: body.fullName,
        relationship: body.relationship,
        phone: body.phone,
        isPrimary: Boolean(body.isPrimary),
      };
      mockEmergencyContacts.push(created);
      return HttpResponse.json(
        {
          data: {
            emergencyContactId: created.id,
            patientId: created.patientId,
            fullName: created.fullName,
            relationship: created.relationship,
            phone: created.phone,
          },
          requestId: 'mock-req-emergency-create',
        },
        { status: 201 },
      );
    },
  ),

  http.patch(
    `${base}/api/v1/patients/:patientId/emergency-contacts/:emergencyContactId`,
    async ({ request, params }) => {
      const patientId = String(params.patientId);
      const emergencyContactId = String(params.emergencyContactId);
      const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
      if (guard.error) return guard.error;

      const body = (await request.json()) as Partial<UpsertEmergencyContactRequest>;
      const target = mockEmergencyContacts.find(
        (e) => e.id === emergencyContactId && e.patientId === patientId,
      );
      if (!target) {
        return HttpResponse.json(
          { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy liên hệ khẩn cấp.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      Object.assign(target, body);
      return HttpResponse.json({ data: target, requestId: 'mock-req-emergency-patch' });
    },
  ),

  http.delete(
    `${base}/api/v1/patients/:patientId/emergency-contacts/:emergencyContactId`,
    ({ request, params }) => {
      const patientId = String(params.patientId);
      const emergencyContactId = String(params.emergencyContactId);
      const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
      if (guard.error) return guard.error;

      const idx = mockEmergencyContacts.findIndex(
        (e) => e.id === emergencyContactId && e.patientId === patientId,
      );
      if (idx >= 0) mockEmergencyContacts.splice(idx, 1);
      return new HttpResponse(null, { status: 204 });
    },
  ),

  http.get(`${base}/api/v1/appointments`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const date = url.searchParams.get('date');
    const patientId = url.searchParams.get('patientId');
    const branchId = url.searchParams.get('branchId');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const page = Number(url.searchParams.get('page') ?? '0');
    const size = Number(url.searchParams.get('size') ?? '20');

    if (patientId && user.roles.includes('RECEPTIONIST')) {
      const profile = mockPatientProfiles.find((p) => p.id === patientId);
      if (profile?.branchId && user.branchId && profile.branchId !== user.branchId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Bệnh nhân ngoài phạm vi cơ sở được phân công.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
    }
    const fromDate = from ? from.slice(0, 10) : null;
    const toDate = to ? to.slice(0, 10) : null;

    const filtered = mockAppointments.filter(
      (a) =>
        canAccessAppointment(user, a) &&
        (!status || a.status === status) &&
        (!date || a.scheduledDate === date) &&
        (!patientId || a.patientId === patientId) &&
        (!branchId || a.branchId === branchId) &&
        (!fromDate || a.scheduledDate >= fromDate) &&
        (!toDate || a.scheduledDate <= toDate),
    );
    const start = Math.max(0, page) * size;
    const items = filtered.slice(start, start + size);

    return HttpResponse.json({
      data: items.map(toAppointmentDto),
      meta: pageMeta(Math.max(0, page), size, filtered.length),
      requestId: 'mock-req-apt-list',
    });
  }),

  http.get(`${base}/api/v1/appointments/:appointmentId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const apt = mockAppointments.find((a) => a.id === String(params.appointmentId));
    if (!apt) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy lịch hẹn.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!canAccessAppointment(user, apt)) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem lịch hẹn này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: toAppointmentDto(apt), requestId: 'mock-req-apt-get' });
  }),

  http.get(`${base}/api/v1/appointments/:appointmentId/history`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const appointmentId = String(params.appointmentId);
    const apt = mockAppointments.find((a) => a.id === appointmentId);
    if (!apt) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy lịch hẹn.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!canAccessAppointment(user, apt)) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem lịch sử.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const items = mockAppointmentHistory.filter((h) => h.appointmentId === appointmentId);
    return HttpResponse.json({
      data: items.map(toAppointmentHistoryDto),
      meta: pageMeta(0, 50, items.length),
      requestId: 'mock-req-apt-history',
    });
  }),

  http.post(
    `${base}/api/v1/appointments/:appointmentId/reschedule`,
    async ({ request, params }) => {
      const user = resolveUserFromToken(request.headers.get('authorization'));
      if (!user) {
        return HttpResponse.json(
          { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      const appointmentId = String(params.appointmentId);
      const apt = mockAppointments.find((a) => a.id === appointmentId);
      if (!apt) {
        return HttpResponse.json(
          { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy lịch hẹn.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (!canAccessAppointment(user, apt)) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền đổi lịch.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      const body = (await request.json()) as RescheduleAppointmentRequest;
      if (!body.newSlotId) {
        return problemResponse(422, 'VALIDATION_ERROR', 'Vui lòng chọn khung giờ mới.', [
          { field: 'newSlotId', message: 'Bắt buộc chọn slot mới.' },
        ]);
      }
      const parsed = parseSlotId(body.newSlotId);
      const targetSlot = parsed
        ? buildMockSlots(parsed.doctorId, parsed.date).find((s) => s.slotId === body.newSlotId)
        : undefined;
      if (!targetSlot || targetSlot.status !== 'AVAILABLE' || targetSlot.remaining <= 0) {
        return problemResponse(409, 'SLOT_ALREADY_BOOKED', 'Khung giờ mới không còn trống.');
      }
      apt.scheduledDate = targetSlot.date;
      apt.startTime = targetSlot.startTime;
      apt.endTime = targetSlot.endTime;
      apt.slotId = targetSlot.slotId;
      mockAppointmentHistory.push({
        id: `hist-${Date.now()}`,
        appointmentId,
        eventType: 'RESCHEDULED',
        fromStatus: apt.status,
        toStatus: apt.status,
        actorRole: user.roles[0],
        reason: body.reason,
        occurredAt: new Date().toISOString(),
      });
      autoResolveAffectedByAppointment(appointmentId);
      return HttpResponse.json({
        data: toAppointmentDto(apt),
        requestId: 'mock-req-apt-reschedule',
      });
    },
  ),

  http.post(`${base}/api/v1/appointments/:appointmentId/cancel`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const appointmentId = String(params.appointmentId);
    const apt = mockAppointments.find((a) => a.id === appointmentId);
    if (!apt) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy lịch hẹn.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!canAccessAppointment(user, apt)) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền hủy lịch.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CancelAppointmentRequest;
    if (!body.reason?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Vui lòng nhập lý do hủy lịch.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const prevStatus = apt.status;
    apt.status = 'CANCELLED';
    mockAppointmentHistory.push({
      id: `hist-${Date.now()}`,
      appointmentId,
      eventType: 'CANCELLED',
      fromStatus: prevStatus,
      toStatus: 'CANCELLED',
      actorRole: user.roles[0],
      reason: body.reason.trim(),
      occurredAt: new Date().toISOString(),
    });
    autoResolveAffectedByAppointment(appointmentId);
    return HttpResponse.json({ data: toAppointmentDto(apt), requestId: 'mock-req-apt-cancel' });
  }),

  http.post(`${base}/api/v1/appointments/:appointmentId/confirm`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.permissions.includes('appointment.manage')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xác nhận lịch hẹn.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const appointmentId = String(params.appointmentId);
    const apt = mockAppointments.find((a) => a.id === appointmentId);
    if (!apt || !canAccessAppointment(user, apt)) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy lịch hẹn.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (apt.status !== 'PENDING') {
      return HttpResponse.json(
        {
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          detail: `Chỉ xác nhận được lịch hẹn đang chờ xác nhận (PENDING), hiện tại: ${apt.status}.`,
        },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const prevStatus = apt.status;
    apt.status = 'CONFIRMED';
    mockAppointmentHistory.push({
      id: `hist-${Date.now()}`,
      appointmentId,
      eventType: 'CONFIRMED',
      fromStatus: prevStatus,
      toStatus: 'CONFIRMED',
      actorRole: user.roles[0],
      occurredAt: new Date().toISOString(),
    });
    return HttpResponse.json({ data: toAppointmentDto(apt), requestId: 'mock-req-apt-confirm' });
  }),

  http.get(`${base}/api/v1/queue-tickets/me`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const items = mockQueueTickets.filter((t) => t.patientId === user.patientId);
    return HttpResponse.json({
      data: items,
      meta: pageMeta(0, 20, items.length),
      requestId: 'mock-req-queue-me',
    });
  }),

  http.get(`${base}/api/v1/queue-tickets/:queueTicketId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const ticket = mockQueueTickets.find(
      (t) => t.queueTicketId === String(params.queueTicketId),
    );
    if (!ticket) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy số thứ tự.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (user.roles.includes('PATIENT') && ticket.patientId !== user.patientId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem phiếu hàng đợi này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const canViewTicket =
      user.roles.includes('ADMIN') ||
      (user.roles.includes('RECEPTIONIST') &&
        (!ticket.branchId || !user.branchId || ticket.branchId === user.branchId)) ||
      (user.roles.includes('DOCTOR') &&
        (!ticket.doctorId || ticket.doctorId === user.doctorId));
    if (!canViewTicket) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem phiếu hàng đợi này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-get' });
  }),

  http.get(`${base}/api/v1/queue-tickets`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    const doctorId = url.searchParams.get('doctorId');
    const roomId = url.searchParams.get('roomId');
    const status = url.searchParams.get('status');
    const date = url.searchParams.get('date');
    const page = Number(url.searchParams.get('page') ?? '0');
    const size = Number(url.searchParams.get('size') ?? '20');

    const items = allQueueTickets()
      .filter((ticket) => {
        if (user.roles.includes('ADMIN')) return true;
        if (user.roles.includes('RECEPTIONIST')) {
          return !user.branchId || ticket.branchId === user.branchId;
        }
        if (user.roles.includes('DOCTOR')) return ticket.doctorId === user.doctorId;
        return ticket.patientId === user.patientId;
      })
      .filter(
        (ticket) =>
          (!branchId || ticket.branchId === branchId) &&
          (!doctorId || ticket.doctorId === doctorId) &&
          (!roomId || ticket.roomId === roomId) &&
          (!status || ticket.status === status) &&
          (!date || localDateOf(ticket.checkedInAt) === date),
      )
      .sort(compareQueueTickets);
    const start = Math.max(0, page) * size;
    return HttpResponse.json({
      data: items.slice(start, start + size),
      meta: pageMeta(Math.max(0, page), size, items.length),
      requestId: 'mock-req-queue-list',
    });
  }),

  http.post(`${base}/api/v1/queue-tickets/:queueTicketId/dispatch`, async ({ request, params }) => {
    const access = queueMutationAccessError(request.headers.get('authorization'));
    if ('response' in access) return access.response;
    const found = queueMutationTicket(access.user, String(params.queueTicketId));
    if ('response' in found) return found.response;
    const ticket = found.ticket;
    if (!isWaitingTicket(ticket)) {
      return problemResponse(
        409,
        'INVALID_STATE_TRANSITION',
        'Chỉ điều phối được lượt đang chờ hoặc đến trễ.',
      );
    }
    const body = (await request.json()) as { doctorId?: string; roomId?: string };
    if (!body.doctorId) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Vui lòng chọn bác sĩ.', [
        { field: 'doctorId', message: 'Bắt buộc chọn bác sĩ.' },
      ]);
    }
    const nextRoomId = body.roomId ?? ticket.roomId ?? null;
    if (body.doctorId === ticket.doctorId && nextRoomId === (ticket.roomId ?? null)) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Lượt khám đã được phân công như vậy.', [
        { field: 'doctorId', message: 'Bác sĩ và phòng không thay đổi.' },
      ]);
    }
    ticket.doctorId = body.doctorId;
    ticket.roomId = nextRoomId;
    return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-dispatch' });
  }),

  http.post(`${base}/api/v1/queue-tickets/:queueTicketId/transfer`, async ({ request, params }) => {
    const access = queueMutationAccessError(request.headers.get('authorization'));
    if ('response' in access) return access.response;
    const found = queueMutationTicket(access.user, String(params.queueTicketId));
    if ('response' in found) return found.response;
    const ticket = found.ticket;
    if (!isWaitingTicket(ticket)) {
      return problemResponse(
        409,
        'INVALID_STATE_TRANSITION',
        'Chỉ chuyển được lượt đang chờ hoặc đến trễ.',
      );
    }
    const body = (await request.json()) as {
      toDoctorId?: string;
      toRoomId?: string;
      reason?: string;
    };
    const reason = (body.reason ?? '').trim();
    if (!body.toDoctorId || !reason) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Vui lòng chọn bác sĩ và nhập lý do.', [
        ...(!body.toDoctorId
          ? [{ field: 'toDoctorId', message: 'Bắt buộc chọn bác sĩ đích.' }]
          : []),
        ...(!reason ? [{ field: 'reason', message: 'Bắt buộc nhập lý do.' }] : []),
      ]);
    }
    if (body.toDoctorId === ticket.doctorId) {
      return problemResponse(422, 'VALIDATION_ERROR', 'Bác sĩ đích phải khác bác sĩ hiện tại.', [
        { field: 'toDoctorId', message: 'Bác sĩ đích phải khác bác sĩ hiện tại.' },
      ]);
    }
    ticket.doctorId = body.toDoctorId;
    if (body.toRoomId) ticket.roomId = body.toRoomId;
    return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-transfer' });
  }),

  http.post(
    `${base}/api/v1/queue-tickets/:queueTicketId/reprioritize`,
    async ({ request, params }) => {
      const access = queueMutationAccessError(request.headers.get('authorization'));
      if ('response' in access) return access.response;
      const found = queueMutationTicket(access.user, String(params.queueTicketId));
      if ('response' in found) return found.response;
      const ticket = found.ticket;
      if (!isWaitingTicket(ticket)) {
        return problemResponse(
          409,
          'INVALID_STATE_TRANSITION',
          'Chỉ đổi ưu tiên được lượt đang chờ hoặc đến trễ.',
        );
      }
      const body = (await request.json()) as { priorityScore?: number; reason?: string };
      const reason = (body.reason ?? '').trim();
      const score = body.priorityScore;
      if (!reason || typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 1000) {
        return problemResponse(
          422,
          'VALIDATION_ERROR',
          'Điểm ưu tiên phải là số nguyên 0–1000 và cần lý do.',
          [
            ...(typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 1000
              ? [{ field: 'priorityScore', message: 'Điểm phải là số nguyên từ 0 đến 1000.' }]
              : []),
            ...(!reason ? [{ field: 'reason', message: 'Bắt buộc nhập lý do.' }] : []),
          ],
        );
      }
      ticket.priorityScore = score;
      return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-reprioritize' });
    },
  ),

  http.post(`${base}/api/v1/queue-tickets/call-next`, async ({ request }) => {
    const access = queueMutationAccessError(request.headers.get('authorization'));
    if ('response' in access) return access.response;
    const user = access.user;
    if (!user.roles.includes('DOCTOR') && !user.roles.includes('ADMIN')) {
      return problemResponse(403, 'FORBIDDEN', 'Chỉ bác sĩ được gọi lượt khám.');
    }
    if (!user.doctorId) {
      return problemResponse(403, 'FORBIDDEN', 'Tài khoản chưa được gán bác sĩ.');
    }
    const status = mockDoctorStatuses[user.doctorId];
    if (status && (status.state === 'OFFLINE' || status.state === 'ON_BREAK')) {
      return problemResponse(
        409,
        'INVALID_STATE_TRANSITION',
        'Bác sĩ đang nghỉ, không thể gọi lượt khám.',
      );
    }
    const held = allQueueTickets().find(
      (t) =>
        t.doctorId === user.doctorId &&
        (t.status === 'CALLED' || t.status === 'IN_PROGRESS'),
    );
    if (held) {
      return problemResponse(
        409,
        'QUEUE_ORDER_CONFLICT',
        'Bác sĩ đang có lượt khám chưa hoàn tất.',
      );
    }
    const eligible = allQueueTickets()
      .filter(
        (t) =>
          t.doctorId === user.doctorId &&
          (!user.branchId || t.branchId === user.branchId) &&
          isWaitingTicket(t),
      )
      .sort(compareQueueTickets)[0];
    if (!eligible) {
      return problemResponse(409, 'QUEUE_ORDER_CONFLICT', 'Không còn lượt chờ phù hợp.');
    }
    eligible.status = 'CALLED';
    eligible.calledAt = new Date().toISOString();
    if (status) {
      status.state = 'BUSY';
      status.currentQueueTicketId = eligible.queueTicketId;
    }
    return HttpResponse.json({ data: eligible, requestId: 'mock-req-queue-call-next' });
  }),

  http.post(
    `${base}/api/v1/queue-tickets/:queueTicketId/call`,
    async ({ request, params }) => {
      const access = queueMutationAccessError(request.headers.get('authorization'));
      if ('response' in access) return access.response;
      const found = queueMutationTicket(access.user, String(params.queueTicketId));
      if ('response' in found) return found.response;
      const ticket = found.ticket;
      if (!isWaitingTicket(ticket)) {
        return problemResponse(
          409,
          'INVALID_STATE_TRANSITION',
          'Chỉ gọi được lượt đang chờ hoặc đến trễ.',
        );
      }
      ticket.status = 'CALLED';
      ticket.calledAt = new Date().toISOString();
      const status = ticket.doctorId ? mockDoctorStatuses[ticket.doctorId] : undefined;
      if (status) {
        status.state = 'BUSY';
        status.currentQueueTicketId = ticket.queueTicketId;
      }
      return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-call' });
    },
  ),

  http.post(
    `${base}/api/v1/queue-tickets/:queueTicketId/start`,
    async ({ request, params }) => {
      const access = queueMutationAccessError(request.headers.get('authorization'));
      if ('response' in access) return access.response;
      const found = queueMutationTicket(access.user, String(params.queueTicketId));
      if ('response' in found) return found.response;
      const ticket = found.ticket;
      if (ticket.status !== 'CALLED') {
        return problemResponse(
          409,
          'INVALID_STATE_TRANSITION',
          'Chỉ bắt đầu được lượt đã gọi.',
        );
      }
      ticket.status = 'IN_PROGRESS';
      ticket.startedAt = new Date().toISOString();
      return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-start' });
    },
  ),

  http.post(
    `${base}/api/v1/queue-tickets/:queueTicketId/complete`,
    async ({ request, params }) => {
      const access = queueMutationAccessError(request.headers.get('authorization'));
      if ('response' in access) return access.response;
      const found = queueMutationTicket(access.user, String(params.queueTicketId));
      if ('response' in found) return found.response;
      const ticket = found.ticket;
      if (ticket.status !== 'IN_PROGRESS') {
        return problemResponse(
          409,
          'INVALID_STATE_TRANSITION',
          'Chỉ hoàn tất được lượt đang khám.',
        );
      }
      ticket.status = 'COMPLETED';
      ticket.completedAt = new Date().toISOString();
      const status = ticket.doctorId ? mockDoctorStatuses[ticket.doctorId] : undefined;
      if (status) {
        status.state = 'AVAILABLE';
        status.currentQueueTicketId = null;
      }
      return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-complete' });
    },
  ),

  http.get(`${base}/api/v1/queue-tickets/:queueTicketId/events`, ({ request, params }) => {
    const access = queueMutationAccessError(request.headers.get('authorization'));
    if ('response' in access) return access.response;
    const found = queueMutationTicket(access.user, String(params.queueTicketId));
    if ('response' in found) return found.response;
    return HttpResponse.json({ data: [], requestId: 'mock-req-queue-events' });
  }),

  http.get(`${base}/api/v1/queue-tickets/:queueTicketId/assignments`, ({ request, params }) => {
    const access = queueMutationAccessError(request.headers.get('authorization'));
    if ('response' in access) return access.response;
    const found = queueMutationTicket(access.user, String(params.queueTicketId));
    if ('response' in found) return found.response;
    return HttpResponse.json({ data: [], requestId: 'mock-req-queue-assignments' });
  }),

  http.put(
    `${base}/api/v1/doctors/:doctorId/operational-status`,
    async ({ request, params }) => {
      const access = queueMutationAccessError(request.headers.get('authorization'));
      if ('response' in access) return access.response;
      const doctorId = String(params.doctorId);
      const status = mockDoctorStatuses[doctorId];
      if (!status) {
        return problemResponse(404, 'RESOURCE_NOT_FOUND', 'Trạng thái vận hành chưa được khởi tạo.');
      }
      const body = (await request.json()) as { state?: string; roomId?: string; note?: string };
      const held = allQueueTickets().find(
        (t) =>
          t.doctorId === doctorId &&
          (t.status === 'CALLED' || t.status === 'IN_PROGRESS'),
      );
      if (held && body.state !== 'BUSY') {
        return problemResponse(
          409,
          'INVALID_STATE_TRANSITION',
          'Bác sĩ đang có lượt khám, chỉ chuyển sang BUSY.',
        );
      }
      status.state = (body.state as typeof status.state) ?? status.state;
      if (body.roomId !== undefined) status.roomId = body.roomId;
      if (body.note !== undefined) status.note = body.note;
      status.updatedAt = new Date().toISOString();
      return HttpResponse.json({ data: status, requestId: 'mock-req-doctor-status-put' });
    },
  ),

  http.get(`${base}/api/v1/check-ins`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    const doctorId = url.searchParams.get('doctorId');
    const date = url.searchParams.get('date');
    const sort = url.searchParams.get('sort') ?? 'checkedInAt,asc';
    const page = Number(url.searchParams.get('page') ?? '0');
    const size = Number(url.searchParams.get('size') ?? '20');

    const items = mockCheckIns
      .filter((checkIn) => {
        const apt = mockAppointments.find((a) => a.id === checkIn.appointmentId);
        if (!apt || !canAccessAppointment(user, apt)) return false;
        if (branchId && apt.branchId !== branchId) return false;
        if (doctorId && apt.doctorId !== doctorId) return false;
        if (date && localDateOf(checkIn.checkedInAt) !== date) return false;
        return true;
      })
      .sort((a, b) => {
        const delta =
          new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime();
        return sort.endsWith('desc') ? -delta : delta;
      });
    const start = Math.max(0, page) * size;
    return HttpResponse.json({
      data: items.slice(start, start + size),
      meta: pageMeta(Math.max(0, page), size, items.length),
      requestId: 'mock-req-checkin-list',
    });
  }),

  http.post(`${base}/api/v1/check-ins`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.roles.some((r) => r === 'RECEPTIONIST' || r === 'DOCTOR' || r === 'ADMIN')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền check-in bệnh nhân.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const idempotencyKey = request.headers.get('idempotency-key');
    if (!idempotencyKey) {
      return HttpResponse.json(
        {
          status: 400,
          code: 'VALIDATION_ERROR',
          detail: 'Thiếu header Idempotency-Key.',
        },
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CheckInRequest;
    const cacheKey = `checkin:${user.id}:${idempotencyKey}`;
    const cached = mockIdempotencyCache.get(cacheKey);
    if (cached && 'checkInId' in cached) {
      if (cached.appointmentId !== body.appointmentId) {
        return HttpResponse.json(
          {
            status: 409,
            code: 'IDEMPOTENCY_KEY_REUSED',
            detail: 'Idempotency-Key đã dùng cho lịch hẹn khác.',
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(
        { data: cached, requestId: 'mock-req-checkin-replay' },
        { status: 201 },
      );
    }

    const apt = mockAppointments.find((a) => a.id === body.appointmentId);
    if (!apt) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy lịch hẹn.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!canAccessAppointment(user, apt)) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Lịch hẹn ngoài phạm vi cơ sở được phân công.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (apt.status !== 'PENDING' && apt.status !== 'CONFIRMED') {
      return HttpResponse.json(
        {
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          detail: 'Lịch hẹn không còn ở trạng thái có thể check-in.',
        },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (mockCheckIns.some((checkIn) => checkIn.appointmentId === apt.id)) {
      return HttpResponse.json(
        {
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          detail: 'Lịch hẹn đã được check-in.',
        },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (localDateOf(new Date()) !== apt.scheduledDate) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'GRACE_PERIOD_EXCEEDED',
          detail: 'Chỉ được check-in trong ngày khám.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const late = minutesLate(apt);
    if (late > GRACE_MINUTES) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'GRACE_PERIOD_EXCEEDED',
          detail: 'Bệnh nhân đến quá thời gian grace 15 phút; vui lòng tiếp nhận walk-in.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const arrivalType = late > 0 ? 'LATE_WITHIN_GRACE' : 'ON_TIME';
    const checkedInAt = new Date().toISOString();
    const doctorIndex = mockDoctors.findIndex((doctor) => doctor.id === apt.doctorId);
    const prefix = String.fromCharCode(65 + Math.max(0, doctorIndex));
    const ticketNumber = nextQueueNumber();
    const position = queuePositionFor(apt.doctorId, checkedInAt);
    const ticket: QueueTicket = {
      queueTicketId: generateUuid(),
      appointmentId: apt.id,
      patientId: apt.patientId,
      doctorId: apt.doctorId,
      branchId: apt.branchId,
      source: 'APPOINTMENT',
      ticketCode: `${prefix}${String(ticketNumber).padStart(3, '0')}`,
      ticketNumber,
      priorityScore: arrivalType === 'ON_TIME' ? 300 : 200,
      roomId: apt.roomId ?? null,
      roomName: apt.roomName,
      doctorName: apt.doctorName,
      status: 'WAITING',
      position,
      estimatedWaitMinutes: (position - 1) * 15,
      checkedInAt,
    };
    const checkIn: CheckIn = {
      checkInId: generateUuid(),
      appointmentId: apt.id,
      patientId: apt.patientId,
      checkedInAt,
      checkInMethod: body.checkInMethod ?? 'RECEPTION',
      arrivalType,
      queueTicket: ticket,
    };

    apt.status = 'CHECKED_IN';
    apt.queueTicketId = ticket.queueTicketId;
    mockQueueTickets.push(ticket);
    mockCheckIns.push(checkIn);
    mockIdempotencyCache.set(cacheKey, checkIn);

    return HttpResponse.json(
      { data: checkIn, requestId: 'mock-req-checkin' },
      { status: 201 },
    );
  }),

  http.post(`${base}/api/v1/walk-ins`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.permissions.includes('queue.walkin.create')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền queue.walkin.create.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const idempKey = request.headers.get('idempotency-key')?.trim();
    if (!idempKey) {
      return HttpResponse.json(
        { status: 400, code: 'BAD_REQUEST', detail: 'Thiếu header Idempotency-Key.' },
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const body = (await request.json()) as CreateWalkInRequest;
    if (!body.patientId || !body.branchId) {
      return HttpResponse.json(
        { status: 400, code: 'BAD_REQUEST', detail: 'Thiếu patientId hoặc branchId.' },
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (user.branchId && body.branchId !== user.branchId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không thể tiếp nhận walk-in ngoài cơ sở phân công.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const cacheKey = `walkin:${user.id}:${idempKey}`;
    const cached = mockIdempotencyCache.get(cacheKey);
    if (cached && 'walkInTicketId' in cached) {
      if (
        cached.patientId !== body.patientId ||
        cached.branchId !== body.branchId ||
        (cached.requestedDoctorId ?? undefined) !== body.requestedDoctorId ||
        (cached.specialtyId ?? undefined) !== body.specialtyId
      ) {
        return HttpResponse.json(
          {
            status: 409,
            code: 'IDEMPOTENCY_KEY_REUSED',
            detail: 'Idempotency-Key đã dùng cho yêu cầu walk-in khác.',
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(
        { data: cached, requestId: 'mock-req-walkin-replay' },
        { status: 201 },
      );
    }

    const patient = mockPatientProfiles.find((p) => p.id === body.patientId);
    if (!patient) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy bệnh nhân.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const today = localDateOf(new Date());
    const waitingCountFor = (doctorId: string) =>
      mockQueueTickets.filter(
        (t) =>
          t.doctorId === doctorId &&
          (t.status === 'WAITING' || t.status === 'LATE') &&
          localDateOf(t.checkedInAt) === today,
      ).length;

    const branchDoctors = mockDoctors.filter(
      (d) =>
        d.status === 'ACTIVE' &&
        d.branchIds.includes(body.branchId) &&
        (!body.specialtyId || d.specialtyIds.includes(body.specialtyId)),
    );

    let chosenDoctor = body.requestedDoctorId
      ? branchDoctors.find((d) => d.id === body.requestedDoctorId)
      : undefined;

    if (body.requestedDoctorId && !chosenDoctor) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'NO_ELIGIBLE_DOCTOR',
          detail: 'Bác sĩ được yêu cầu không làm việc tại cơ sở hoặc không khớp chuyên khoa.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    if (!chosenDoctor) {
      const eligible = branchDoctors
        .filter((d) => d.operationalStatus !== 'OFF_DUTY' && d.operationalStatus !== 'ON_BREAK')
        .sort((a, b) => waitingCountFor(a.id) - waitingCountFor(b.id));
      chosenDoctor = eligible[0];
    }

    if (!chosenDoctor) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'NO_ELIGIBLE_DOCTOR',
          detail: 'Không có bác sĩ đang làm việc phù hợp tại cơ sở hôm nay.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const avail = mockProviderAvailability.find(
      (slot) =>
        slot.doctorId === chosenDoctor.id &&
        slot.branchId === body.branchId &&
        slot.date === today,
    );
    const checkedInAt = new Date().toISOString();
    const ticketNumber = nextQueueNumber();
    const position = queuePositionFor(chosenDoctor.id, checkedInAt);
    const ticket: QueueTicket = {
      queueTicketId: generateUuid(),
      appointmentId: null,
      patientId: patient.id,
      doctorId: chosenDoctor.id,
      branchId: body.branchId,
      source: 'WALK_IN',
      ticketCode: `W${String(ticketNumber).padStart(3, '0')}`,
      ticketNumber,
      priorityScore: 100,
      roomId: null,
      roomName: avail?.roomName ?? 'Phòng tiếp nhận 101',
      doctorName: chosenDoctor.fullName,
      status: 'WAITING',
      position,
      estimatedWaitMinutes: Math.max(5, position * 10),
      checkedInAt,
    };
    mockQueueTickets.push(ticket);

    const walkIn: WalkInTicket = {
      walkInTicketId: generateUuid(),
      patientId: patient.id,
      branchId: body.branchId,
      specialtyId: body.specialtyId ?? null,
      requestedDoctorId: body.requestedDoctorId ?? null,
      reason: body.reason?.trim() || null,
      queueTicket: ticket,
    };
    mockIdempotencyCache.set(cacheKey, walkIn);

    return HttpResponse.json(
      { data: walkIn, requestId: 'mock-req-walkin' },
      { status: 201 },
    );
  }),

  http.post(
    `${base}/api/v1/queue-tickets/:queueTicketId/mark-late`,
    async ({ request, params }) => {
      const user = resolveUserFromToken(request.headers.get('authorization'));
      if (!user) {
        return HttpResponse.json(
          { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      const ticket = mockQueueTickets.find(
        (t) => t.queueTicketId === String(params.queueTicketId),
      );
      if (!ticket) {
        return HttpResponse.json(
          { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy số thứ tự.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (user.roles.includes('RECEPTIONIST') && user.branchId && ticket.branchId !== user.branchId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Số thứ tự ngoài phạm vi cơ sở.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      const apt = ticket.appointmentId
        ? mockAppointments.find((a) => a.id === ticket.appointmentId)
        : undefined;
      if (ticket.source !== 'APPOINTMENT' || !apt) {
        return HttpResponse.json(
          {
            status: 409,
            code: 'INVALID_STATE_TRANSITION',
            detail: 'Chỉ đánh dấu trễ cho lượt khám có lịch hẹn.',
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (ticket.status !== 'WAITING' && ticket.status !== 'CALLED') {
        return HttpResponse.json(
          {
            status: 409,
            code: 'INVALID_STATE_TRANSITION',
            detail: 'Số thứ tự không còn ở trạng thái chờ.',
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (minutesLate(apt) > GRACE_MINUTES) {
        return HttpResponse.json(
          {
            status: 422,
            code: 'GRACE_PERIOD_EXCEEDED',
            detail: 'Đã quá thời gian grace 15 phút.',
          },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      await request.json().catch(() => ({} as ReasonRequest));
      ticket.status = 'LATE';
      ticket.priorityScore = 200;
      return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-late' });
    },
  ),

  http.post(
    `${base}/api/v1/queue-tickets/:queueTicketId/mark-no-show`,
    async ({ request, params }) => {
      const user = resolveUserFromToken(request.headers.get('authorization'));
      if (!user) {
        return HttpResponse.json(
          { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      const ticket = mockQueueTickets.find(
        (t) => t.queueTicketId === String(params.queueTicketId),
      );
      if (!ticket) {
        return HttpResponse.json(
          { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy số thứ tự.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (user.roles.includes('RECEPTIONIST') && user.branchId && ticket.branchId !== user.branchId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Số thứ tự ngoài phạm vi cơ sở.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (
        ticket.status === 'COMPLETED' ||
        ticket.status === 'CANCELLED' ||
        ticket.status === 'NO_SHOW' ||
        ticket.status === 'TRANSFERRED'
      ) {
        return HttpResponse.json(
          {
            status: 409,
            code: 'INVALID_STATE_TRANSITION',
            detail: 'Số thứ tự đã kết thúc, không thể đánh dấu không đến.',
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      await request.json().catch(() => ({} as ReasonRequest));
      ticket.status = 'NO_SHOW';
      ticket.position = null;
      ticket.estimatedWaitMinutes = null;
      if (ticket.appointmentId) {
        const apt = mockAppointments.find((a) => a.id === ticket.appointmentId);
        if (apt) apt.status = 'EXPIRED';
      }
      return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-no-show' });
    },
  ),

  http.get(`${base}/api/v1/notifications`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const pageParam = Number(url.searchParams.get('page') ?? 0);
    const page = Number.isFinite(pageParam) ? Math.max(0, pageParam) : 0;
    const pageSizeParam = Number(url.searchParams.get('pageSize') ?? 20);
    const pageSize = Number.isFinite(pageSizeParam)
      ? Math.min(100, Math.max(1, pageSizeParam))
      : 20;
    const unreadOnly = url.searchParams.get('unreadOnly') === 'true';
    const notificationType = url.searchParams.get('notificationType');
    const items = mockNotifications
      .filter((n) => n.recipientUserId === user.id)
      .filter((n) => (unreadOnly ? n.readAt === null : true))
      .filter((n) => (notificationType ? n.notificationType === notificationType : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = page * pageSize;
    return HttpResponse.json({
      data: {
        items: items.slice(start, start + pageSize).map(toNotificationDto),
        page,
        pageSize,
        total: items.length,
      },
      requestId: 'mock-req-notif-list',
    });
  }),

  http.get(`${base}/api/v1/notifications/:notificationId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const notif = mockNotifications.find(
      (n) => n.notificationId === String(params.notificationId),
    );
    if (!notif) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy thông báo.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (notif.recipientUserId !== user.id) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem thông báo này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({
      data: toNotificationDto(notif),
      requestId: 'mock-req-notif-get',
    });
  }),

  http.post(`${base}/api/v1/notifications/:notificationId/read`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const notif = mockNotifications.find(
      (n) => n.notificationId === String(params.notificationId),
    );
    if (!notif) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy thông báo.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (notif.recipientUserId !== user.id) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật thông báo này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    notif.readAt = notif.readAt ?? new Date().toISOString();
    return HttpResponse.json({
      data: toNotificationDto(notif),
      requestId: 'mock-req-notif-read',
    });
  }),

  http.post(`${base}/api/v1/notifications/read-all`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    let updatedCount = 0;
    for (const n of mockNotifications) {
      if (n.recipientUserId === user.id && n.readAt === null) {
        n.readAt = new Date().toISOString();
        updatedCount += 1;
      }
    }
    return HttpResponse.json({
      data: { updatedCount },
      requestId: 'mock-req-notif-read-all',
    });
  }),

  http.get(`${base}/api/v1/notification-preferences/me`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({
      data: mockNotificationPreferences,
      requestId: 'mock-req-notif-prefs-get',
    });
  }),

  http.put(`${base}/api/v1/notification-preferences/me`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateNotificationPreferencesRequest;
    const disabled = mockNotificationPreferences.disabledChannels ?? [];
    if (
      (disabled.includes('EMAIL') && body.emailEnabled) ||
      (disabled.includes('SMS') && body.smsEnabled) ||
      (disabled.includes('IN_APP') && body.inAppEnabled)
    ) {
      return HttpResponse.json(
        { status: 422, code: 'CHANNEL_DISABLED', detail: 'Kênh nhận đã bị vô hiệu hóa bởi hệ thống.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    Object.assign(mockNotificationPreferences, body);
    return HttpResponse.json({
      data: mockNotificationPreferences,
      requestId: 'mock-req-notif-prefs-put',
    });
  }),

  http.get(`${base}/api/v1/clinical/encounters/me`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const items = mockPublishedEncounters.filter(
      (e) => e.patientId === user.patientId && e.status === 'PUBLISHED',
    );
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
  }),

  http.get(`${base}/api/v1/clinical/encounters`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (
      !user.permissions.includes('encounter.read.assigned') &&
      !user.permissions.includes('clinical.audit.read')
    ) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền xem danh sách lần khám.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId');
    const patientId = url.searchParams.get('patientId');
    const status = url.searchParams.get('status');
    const page = Number(url.searchParams.get('page') ?? '1');
    const pageSize = Number(url.searchParams.get('pageSize') ?? '20');

    const items = mockPublishedEncounters
      .filter((e) => {
        if (user.roles.includes('ADMIN') && user.permissions.includes('clinical.audit.read')) {
          return true;
        }
        return e.doctorId === user.doctorId;
      })
      .filter(
        (e) =>
          (!doctorId || e.doctorId === doctorId) &&
          (!patientId || e.patientId === patientId) &&
          (!status || e.status === status),
      );
    const start = (Math.max(1, page) - 1) * pageSize;
    return HttpResponse.json({
      items: items.slice(start, start + pageSize),
      page,
      pageSize,
      total: items.length,
    });
  }),

  http.post(`${base}/api/v1/clinical/encounters`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.permissions.includes('encounter.create')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền encounter.create.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateEncounterRequest;
    if (!body.patientId) {
      return HttpResponse.json(
        { status: 400, code: 'BAD_REQUEST', detail: 'Thiếu patientId.' },
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const patient = mockPatientProfiles.find((p) => p.id === body.patientId);
    // Contract EncounterCreateRequest has no appointmentId: derive it from the ticket.
    const ticket = body.queueTicketId
      ? mockQueueBoardTickets.find((t) => t.queueTicketId === body.queueTicketId)
      : undefined;
    const created: PublishedEncounter = {
      id: generateUuid(),
      encounterCode: `ENC-${1030 + mockPublishedEncounters.length}`,
      patientId: body.patientId,
      patientName: patient?.fullName ?? 'Bệnh nhân',
      doctorId: body.doctorId ?? user.doctorId ?? undefined,
      doctorName: user.fullName,
      branchId: body.branchId ?? user.branchId ?? undefined,
      specialtyName: 'Nội tổng quát',
      appointmentId: ticket?.appointmentId ?? null,
      queueTicketId: body.queueTicketId ?? null,
      visitDate: localDateOf(new Date()),
      chiefComplaint: body.chiefComplaint,
      summary: '',
      status: 'IN_PROGRESS',
      publishedAt: '',
    };
    mockPublishedEncounters.unshift(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc) {
      return HttpResponse.json(
        { status: 404, code: 'ENCOUNTER_NOT_FOUND', detail: 'Không tìm thấy hồ sơ khám.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (user.roles.includes('DOCTOR')) {
      if (enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Chỉ bác sĩ được phân công mới truy cập được encounter.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(enc);
    }
    if (enc.patientId !== user.patientId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem hồ sơ này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(enc);
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc) {
      return HttpResponse.json(
        { status: 404, code: 'ENCOUNTER_NOT_FOUND', detail: 'Không tìm thấy hồ sơ khám.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật encounter này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (enc.status === 'PUBLISHED') {
      return HttpResponse.json(
        { status: 409, code: 'ENCOUNTER_ALREADY_PUBLISHED', detail: 'Hồ sơ đã công bố, không thể chỉnh sửa.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateEncounterRequest;
    // Contract PatchMedicalEncountersRequest has no summary/diagnosis fields;
    // the clinical summary is persisted as a SUMMARY note by the FE.
    if (body.chiefComplaint !== undefined) enc.chiefComplaint = body.chiefComplaint ?? undefined;
    return HttpResponse.json(enc);
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/complete`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.publish') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền encounter.publish hoặc ngoài phạm vi phân công.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (enc.status === 'PUBLISHED') {
      return HttpResponse.json(
        { status: 409, code: 'ENCOUNTER_ALREADY_PUBLISHED', detail: 'Hồ sơ đã công bố, không thể hoàn tất lại.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const diags = mockEncounterDiagnoses.filter((d) => d.encounterId === enc.id);
    const notes = mockEncounterNotes.filter((n) => n.encounterId === enc.id);
    if (diags.length === 0 || notes.length === 0) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Cần tối thiểu chẩn đoán và ghi chú chuyên môn trước khi hoàn tất.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    enc.status = 'COMPLETED';
    const audit: ClinicalAuditLog = {
      auditId: generateUuid(),
      encounterId: enc.id,
      action: 'COMPLETE',
      actorUserId: user.id,
      actorName: user.fullName,
      actorRole: 'DOCTOR',
      occurredAt: new Date().toISOString(),
      detail: 'Hoàn tất lần khám trước khi công bố',
    };
    mockClinicalAuditLogs.unshift(audit);
    return HttpResponse.json(enc);
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/publish`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.publish') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền encounter.publish hoặc ngoài phạm vi phân công.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const diags = mockEncounterDiagnoses.filter((d) => d.encounterId === enc.id);
    const notes = mockEncounterNotes.filter((n) => n.encounterId === enc.id);
    if (diags.length === 0 || notes.length === 0) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Chưa đủ dữ liệu tối thiểu (chẩn đoán, ghi chú) để công bố.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const now = new Date().toISOString();
    const primary = diags.find((d) => d.diagnosisKind === 'PRIMARY') ?? diags[0];
    const diagText = primary
      ? `${primary.diagnosisCode ? `${primary.diagnosisCode} - ` : ''}${primary.diagnosisName}`
      : enc.diagnosis;
    enc.status = 'PUBLISHED';
    enc.publishedAt = now;
    if (diagText) enc.diagnosis = diagText;

    const versions = mockMedicalRecordVersions.filter((v) => v.encounterId === enc.id);
    const version: MedicalRecordVersion = {
      versionId: generateUuid(),
      encounterId: enc.id,
      versionNumber: versions.length + 1,
      status: 'PUBLISHED',
      summarySnapshot: enc.summary ?? enc.chiefComplaint,
      diagnosisSnapshot: diagText,
      publishedByUserId: user.id,
      publishedByName: user.fullName,
      publishedAt: now,
    };
    mockMedicalRecordVersions.unshift(version);

    const audit: ClinicalAuditLog = {
      auditId: generateUuid(),
      encounterId: enc.id,
      action: 'PUBLISH',
      actorUserId: user.id,
      actorName: user.fullName,
      actorRole: 'DOCTOR',
      occurredAt: now,
      detail: `Công bố hồ sơ phiên bản v${version.versionNumber}`,
    };
    mockClinicalAuditLogs.unshift(audit);

    // Real Clinical publish returns the published encounter DTO (with
    // recordVersion), not a MedicalRecordVersion — mirror that shape.
    return HttpResponse.json(
      { ...enc, encounterId: enc.id, recordVersion: version.versionNumber },
      { status: 201 },
    );
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/versions`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem lịch sử phiên bản.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(
      mockMedicalRecordVersions.filter((v) => v.encounterId === enc.id),
    );
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/audit-logs`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (
      !enc ||
      !user.permissions.includes('clinical.audit.read') ||
      (user.roles.includes('DOCTOR') && enc.doctorId !== user.doctorId)
    ) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền clinical.audit.read hoặc ngoài phạm vi.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(
      mockClinicalAuditLogs.filter((a) => a.encounterId === enc.id),
    );
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/notes`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || (user.roles.includes('DOCTOR') ? enc.doctorId !== user.doctorId : enc.patientId !== user.patientId || enc.status !== 'PUBLISHED')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền truy cập.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockEncounterNotes.filter((n) => n.encounterId === enc.id));
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/notes`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền ghi chú cho encounter này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateEncounterNoteRequest;
    if (!body.content?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Nội dung ghi chú không được để trống.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const created: EncounterNote = {
      noteId: generateUuid(),
      encounterId: enc.id,
      noteType: body.noteType ?? 'CLINICAL',
      content: body.content.trim(),
      createdAt: new Date().toISOString(),
    };
    mockEncounterNotes.push(created);
    if (created.noteType === 'SUMMARY') {
      enc.summaryNoteId = created.noteId;
      enc.summary = created.content;
    }
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId/notes/:noteId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật ghi chú.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const note = mockEncounterNotes.find((n) => n.noteId === params.noteId && n.encounterId === enc.id);
    if (!note) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy ghi chú.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateEncounterNoteRequest;
    if (body.noteType !== undefined) note.noteType = body.noteType;
    if (body.content !== undefined) note.content = body.content.trim();
    note.updatedAt = new Date().toISOString();
    if (note.noteType === 'SUMMARY') {
      enc.summaryNoteId = note.noteId;
      enc.summary = note.content;
    }
    return HttpResponse.json(note);
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/symptoms`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || (user.roles.includes('DOCTOR') ? enc.doctorId !== user.doctorId : enc.patientId !== user.patientId || enc.status !== 'PUBLISHED')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền truy cập.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockEncounterSymptoms.filter((s) => s.encounterId === enc.id));
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/symptoms`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật triệu chứng.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateEncounterSymptomRequest;
    if (!body.symptomName?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Tên triệu chứng là bắt buộc.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    // Wire DTO (CreateSymptomDto): onsetAt + integer severity 1–10. Store the
    // raw wire values; the FE endpoint layer maps them to the view model.
    const created: EncounterSymptom = {
      symptomId: generateUuid(),
      encounterId: enc.id,
      symptomName: body.symptomName.trim(),
      onsetAt: body.onsetAt ?? null,
      severity: (body.severity ?? undefined) as EncounterSymptom['severity'],
      description: body.description?.trim() || undefined,
      recordedAt: new Date().toISOString(),
    };
    mockEncounterSymptoms.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId/symptoms/:symptomId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật triệu chứng.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const symptom = mockEncounterSymptoms.find((s) => s.symptomId === params.symptomId && s.encounterId === enc.id);
    if (!symptom) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy triệu chứng.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateEncounterSymptomRequest;
    if (body.symptomName !== undefined) symptom.symptomName = body.symptomName.trim();
    if (body.onsetAt !== undefined) symptom.onsetAt = body.onsetAt;
    if (body.severity !== undefined) {
      symptom.severity = (body.severity ?? undefined) as EncounterSymptom['severity'];
    }
    if (body.description !== undefined) symptom.description = body.description?.trim() || undefined;
    return HttpResponse.json(symptom);
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/findings`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || (user.roles.includes('DOCTOR') ? enc.doctorId !== user.doctorId : enc.patientId !== user.patientId || enc.status !== 'PUBLISHED')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền truy cập.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockEncounterFindings.filter((f) => f.encounterId === enc.id));
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/findings`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền ghi nhận khám lâm sàng.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateEncounterFindingRequest;
    // Wire DTO (CreateFindingDto): findingName required; the FE maps the exam
    // area onto bodySystem/findingName, the result text onto notes and the
    // vital signs onto findingValue. Store the view shape for the fixtures.
    if (!body.findingName?.trim() || !body.notes?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Vùng khám và kết quả khám là bắt buộc.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const created: EncounterFinding = {
      findingId: generateUuid(),
      encounterId: enc.id,
      findingArea: (body.bodySystem?.trim() || body.findingName.trim()),
      findingSummary: body.notes.trim(),
      vitalSigns: body.findingValue?.trim() || undefined,
      recordedAt: new Date().toISOString(),
    };
    mockEncounterFindings.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId/findings/:findingId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật khám lâm sàng.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const finding = mockEncounterFindings.find((f) => f.findingId === params.findingId && f.encounterId === enc.id);
    if (!finding) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy kết quả khám.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateEncounterFindingRequest;
    if (body.bodySystem !== undefined) finding.findingArea = (body.bodySystem ?? '').trim();
    if (body.findingName !== undefined) finding.findingArea = body.findingName.trim();
    if (body.notes !== undefined) finding.findingSummary = (body.notes ?? '').trim();
    if (body.findingValue !== undefined) finding.vitalSigns = body.findingValue?.trim() || undefined;
    return HttpResponse.json(finding);
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/diagnoses`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (user.roles.includes('DOCTOR')) {
      if (!enc || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem chẩn đoán.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(mockEncounterDiagnoses.filter((d) => d.encounterId === enc.id));
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockEncounterDiagnoses.filter((d) => d.encounterId === enc.id));
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/diagnoses`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('diagnosis.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền diagnosis.manage hoặc ngoài phạm vi phân công.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateEncounterDiagnosisRequest;
    if (!body.diagnosisName?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Tên chẩn đoán là bắt buộc.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const created: EncounterDiagnosis = {
      diagnosisId: generateUuid(),
      encounterId: enc.id,
      diagnosisCode: body.diagnosisCode?.trim() || undefined,
      diagnosisName: body.diagnosisName.trim(),
      diagnosisKind: body.diagnosisKind ?? 'PRIMARY',
      notes: body.notes?.trim() || undefined,
      diagnosedAt: new Date().toISOString(),
    };
    mockEncounterDiagnoses.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId/diagnoses/:diagnosisId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('diagnosis.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật chẩn đoán.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const diag = mockEncounterDiagnoses.find((d) => d.diagnosisId === params.diagnosisId && d.encounterId === enc.id);
    if (!diag) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy chẩn đoán.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateEncounterDiagnosisRequest;
    if (body.diagnosisCode !== undefined) diag.diagnosisCode = body.diagnosisCode.trim();
    if (body.diagnosisName !== undefined) diag.diagnosisName = body.diagnosisName.trim();
    if (body.diagnosisKind !== undefined) diag.diagnosisKind = body.diagnosisKind;
    if (body.notes !== undefined) diag.notes = body.notes.trim();
    return HttpResponse.json(diag);
  }),

  http.get(`${base}/api/v1/clinical/test-catalog`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.permissions.includes('diagnostic.manage')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền diagnostic.manage.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const kw = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockTestCatalog.filter(
      (t) =>
        t.status === 'ACTIVE' &&
        (!kw ||
          t.testName.toLowerCase().includes(kw) ||
          t.testCode.toLowerCase().includes(kw) ||
          t.category.toLowerCase().includes(kw)),
    );
    return HttpResponse.json(items);
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/test-orders`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (user.roles.includes('DOCTOR')) {
      if (!enc || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem chỉ định xét nghiệm.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(mockTestOrders.filter((o) => o.encounterId === enc.id));
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockTestOrders.filter((o) => o.encounterId === enc.id));
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/test-orders`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền diagnostic.manage hoặc ngoài phạm vi phân công.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateTestOrderRequest;
    const created: TestOrder = {
      testOrderId: generateUuid(),
      encounterId: enc.id,
      orderCode: `XN-${1030 + mockTestOrders.length}`,
      status: 'REQUESTED',
      clinicalIndication: body.clinicalIndication?.trim() || undefined,
      orderedAt: new Date().toISOString(),
    };
    mockTestOrders.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.get(`${base}/api/v1/clinical/test-orders/:testOrderId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const order = mockTestOrders.find((o) => o.testOrderId === params.testOrderId);
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (!order || !enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền truy cập test order.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(order);
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId/test-orders/:testOrderId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    const order = mockTestOrders.find((o) => o.testOrderId === params.testOrderId && o.encounterId === params.encounterId);
    if (!enc || !order || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật test order.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateTestOrderRequest;
    if (body.status) order.status = body.status;
    if (body.clinicalIndication !== undefined) order.clinicalIndication = body.clinicalIndication;
    return HttpResponse.json(order);
  }),

  http.get(`${base}/api/v1/clinical/test-orders/:testOrderId/items`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const order = mockTestOrders.find((o) => o.testOrderId === params.testOrderId);
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (user.roles.includes('DOCTOR')) {
      if (!enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem danh mục xét nghiệm đã chỉ định.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(mockTestOrderItems.filter((i) => i.testOrderId === order?.testOrderId));
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockTestOrderItems.filter((i) => i.testOrderId === order?.testOrderId));
  }),

  http.post(`${base}/api/v1/clinical/test-orders/:testOrderId/items`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const order = mockTestOrders.find((o) => o.testOrderId === params.testOrderId);
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (!order || !enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền thêm xét nghiệm vào phiếu.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateTestOrderItemRequest;
    const cat = mockTestCatalog.find((c) => c.testCatalogId === body.testCatalogId);
    if (!cat) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy xét nghiệm trong danh mục.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const created: TestOrderItem = {
      testOrderItemId: generateUuid(),
      testOrderId: order.testOrderId,
      testCatalogId: cat.testCatalogId,
      testCodeSnapshot: cat.testCode,
      testNameSnapshot: cat.testName,
      unitSnapshot: cat.unit,
      referenceRangeSnapshot: cat.referenceRange,
      priceSnapshot: cat.priceAmount ?? undefined,
      status: 'REQUESTED',
      createdAt: new Date().toISOString(),
    };
    mockTestOrderItems.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/test-order-items/:itemId/status`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const item = mockTestOrderItems.find((i) => i.testOrderItemId === params.itemId);
    const order = item ? mockTestOrders.find((o) => o.testOrderId === item.testOrderId) : null;
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (!item || !enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền đổi trạng thái xét nghiệm.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as ChangeTestOrderItemStatusRequest;
    item.status = body.status;
    return HttpResponse.json(item);
  }),

  http.get(`${base}/api/v1/clinical/test-order-items/:itemId/results`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const item = mockTestOrderItems.find((i) => i.testOrderItemId === params.itemId);
    const order = item ? mockTestOrders.find((o) => o.testOrderId === item.testOrderId) : null;
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (user.roles.includes('DOCTOR')) {
      if (!enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem kết quả xét nghiệm.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(mockTestResults.filter((r) => r.testOrderItemId === item?.testOrderItemId));
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockTestResults.filter((r) => r.testOrderItemId === item?.testOrderItemId));
  }),

  http.post(`${base}/api/v1/clinical/test-order-items/:itemId/results`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const item = mockTestOrderItems.find((i) => i.testOrderItemId === params.itemId);
    const order = item ? mockTestOrders.find((o) => o.testOrderId === item.testOrderId) : null;
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (!item || !enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền nhập kết quả xét nghiệm.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateTestResultRequest;
    if (body.resultData?.value === undefined || String(body.resultData.value).trim() === '') {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Chỉ số / kết quả xét nghiệm là bắt buộc.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const created: TestResult = {
      testResultId: generateUuid(),
      testOrderItemId: item.testOrderItemId,
      resultStatus: body.resultStatus ?? 'PRELIMINARY',
      resultSummary: body.resultSummary?.trim() || undefined,
      resultData: {
        ...body.resultData,
        unit: body.resultData.unit ?? item.unitSnapshot,
        referenceRange: body.resultData.referenceRange ?? item.referenceRangeSnapshot,
      },
      performedAt: new Date().toISOString(),
      sourceSystem: 'MANUAL_CLINICAL',
    };
    mockTestResults.push(created);
    item.status = 'IN_PROGRESS';
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/test-results/:resultId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const res = mockTestResults.find((r) => r.testResultId === params.resultId);
    const item = res ? mockTestOrderItems.find((i) => i.testOrderItemId === res.testOrderItemId) : null;
    const order = item ? mockTestOrders.find((o) => o.testOrderId === item.testOrderId) : null;
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (!res || !enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền sửa kết quả xét nghiệm.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (res.verifiedAt || res.resultStatus === 'FINAL') {
      return HttpResponse.json(
        { status: 409, code: 'RESULT_ALREADY_VERIFIED', detail: 'Kết quả đã được xác minh, không thể chỉnh sửa.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateTestResultRequest;
    if (body.resultSummary !== undefined) res.resultSummary = body.resultSummary.trim();
    if (body.resultData) res.resultData = { ...res.resultData, ...body.resultData };
    return HttpResponse.json(res);
  }),

  http.post(`${base}/api/v1/clinical/test-results/:resultId/verify`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const res = mockTestResults.find((r) => r.testResultId === params.resultId);
    const item = res ? mockTestOrderItems.find((i) => i.testOrderItemId === res.testOrderItemId) : null;
    const order = item ? mockTestOrders.find((o) => o.testOrderId === item.testOrderId) : null;
    const enc = order ? mockPublishedEncounters.find((e) => e.id === order.encounterId) : null;
    if (!res || !item || !enc || !user.permissions.includes('diagnostic.manage') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xác minh kết quả xét nghiệm.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    res.resultStatus = 'FINAL';
    res.verifiedAt = new Date().toISOString();
    item.status = 'COMPLETED';
    return HttpResponse.json(res);
  }),

  http.get(`${base}/api/v1/clinical/test-results/:resultId/files`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.permissions.includes('diagnostic.manage')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền diagnostic.manage.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockDiagnosticFiles.filter((f) => f.testResultId === params.resultId));
  }),

  http.post(`${base}/api/v1/clinical/test-results/:resultId/files`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (!user.permissions.includes('diagnostic.manage')) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Thiếu quyền diagnostic.manage.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateDiagnosticFileRequest;
    const created: DiagnosticFile = {
      fileId: generateUuid(),
      testResultId: String(params.resultId),
      fileName: body.fileName.trim(),
      contentType: body.contentType,
      sizeBytes: body.fileSizeBytes,
      uploadedAt: new Date().toISOString(),
    };
    mockDiagnosticFiles.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/prescriptions`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (user.roles.includes('DOCTOR')) {
      if (!enc || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Chỉ bác sĩ được phân công mới xem được đơn thuốc.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(mockPrescriptions.filter((p) => p.encounterId === enc.id));
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockPrescriptions.filter((p) => p.encounterId === enc.id));
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/prescriptions`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền tạo đơn thuốc cho encounter này.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreatePrescriptionRequest;
    const created: Prescription = {
      prescriptionId: generateUuid(),
      encounterId: enc.id,
      prescriptionCode: `RX-${1030 + mockPrescriptions.length}`,
      status: 'DRAFT',
      instructions: body.instructions?.trim() || undefined,
    };
    mockPrescriptions.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId/prescriptions/:prescriptionId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    const rx = mockPrescriptions.find((p) => p.prescriptionId === params.prescriptionId && p.encounterId === params.encounterId);
    if (!enc || !rx || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật đơn thuốc.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (rx.status === 'ISSUED') {
      return HttpResponse.json(
        { status: 409, code: 'PRESCRIPTION_ALREADY_ISSUED', detail: 'Đơn thuốc đã phát hành, không thể chỉnh sửa.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdatePrescriptionRequest;
    if (body.instructions !== undefined) rx.instructions = body.instructions.trim();
    if (body.status !== undefined) rx.status = body.status;
    return HttpResponse.json(rx);
  }),

  http.get(`${base}/api/v1/clinical/prescriptions/:prescriptionId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const rx = mockPrescriptions.find((p) => p.prescriptionId === params.prescriptionId);
    const enc = rx ? mockPublishedEncounters.find((e) => e.id === rx.encounterId) : null;
    if (user.roles.includes('DOCTOR')) {
      if (!enc || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem đơn thuốc.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(rx);
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(rx);
  }),

  http.post(`${base}/api/v1/clinical/prescriptions/:prescriptionId/issue`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const rx = mockPrescriptions.find((p) => p.prescriptionId === params.prescriptionId);
    const enc = rx ? mockPublishedEncounters.find((e) => e.id === rx.encounterId) : null;
    if (!rx || !enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền phát hành đơn thuốc.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const items = mockPrescriptionItems.filter((i) => i.prescriptionId === rx.prescriptionId);
    if (items.length === 0) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Đơn thuốc phải có ít nhất 1 thuốc trước khi phát hành.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    rx.status = 'ISSUED';
    rx.issuedAt = new Date().toISOString();
    return HttpResponse.json(rx);
  }),

  http.get(`${base}/api/v1/clinical/prescriptions/:prescriptionId/items`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const rx = mockPrescriptions.find((p) => p.prescriptionId === params.prescriptionId);
    const enc = rx ? mockPublishedEncounters.find((e) => e.id === rx.encounterId) : null;
    if (user.roles.includes('DOCTOR')) {
      if (!enc || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem danh sách thuốc.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(
        mockPrescriptionItems.filter((i) => i.prescriptionId === rx?.prescriptionId),
      );
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(
      mockPrescriptionItems.filter((i) => i.prescriptionId === rx?.prescriptionId),
    );
  }),

  http.post(`${base}/api/v1/clinical/prescriptions/:prescriptionId/items`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const rx = mockPrescriptions.find((p) => p.prescriptionId === params.prescriptionId);
    const enc = rx ? mockPublishedEncounters.find((e) => e.id === rx.encounterId) : null;
    if (!rx || !enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền thêm thuốc vào đơn.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (rx.status === 'ISSUED') {
      return HttpResponse.json(
        { status: 409, code: 'PRESCRIPTION_ALREADY_ISSUED', detail: 'Đơn thuốc đã phát hành, không thể thêm thuốc.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreatePrescriptionItemRequest;
    if (!body.medicationName?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Tên thuốc là bắt buộc.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const created: PrescriptionItem = {
      prescriptionItemId: generateUuid(),
      prescriptionId: rx.prescriptionId,
      medicationCode: body.medicationCode?.trim() || undefined,
      medicationName: body.medicationName.trim(),
      strength: body.strength?.trim() || undefined,
      dosage: body.dosage?.trim() || undefined,
      route: body.route?.trim() || 'Uống',
      frequency: body.frequency?.trim() || undefined,
      durationDays: body.durationDays,
      quantity: body.quantity,
      usageInstruction: body.usageInstruction?.trim() || undefined,
    };
    mockPrescriptionItems.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/prescription-items/:itemId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const item = mockPrescriptionItems.find((i) => i.prescriptionItemId === params.itemId);
    const rx = item ? mockPrescriptions.find((p) => p.prescriptionId === item.prescriptionId) : null;
    const enc = rx ? mockPublishedEncounters.find((e) => e.id === rx.encounterId) : null;
    if (!item || !rx || !enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền sửa thuốc trong đơn.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (rx.status === 'ISSUED') {
      return HttpResponse.json(
        { status: 409, code: 'PRESCRIPTION_ALREADY_ISSUED', detail: 'Đơn thuốc đã phát hành, không thể chỉnh sửa.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdatePrescriptionItemRequest;
    Object.assign(item, body);
    return HttpResponse.json(item);
  }),

  http.delete(`${base}/api/v1/clinical/prescription-items/:itemId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const idx = mockPrescriptionItems.findIndex((i) => i.prescriptionItemId === params.itemId);
    const item = idx >= 0 ? mockPrescriptionItems[idx] : null;
    const rx = item ? mockPrescriptions.find((p) => p.prescriptionId === item.prescriptionId) : null;
    const enc = rx ? mockPublishedEncounters.find((e) => e.id === rx.encounterId) : null;
    if (!item || !rx || !enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xóa thuốc.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (rx.status === 'ISSUED') {
      return HttpResponse.json(
        { status: 409, code: 'PRESCRIPTION_ALREADY_ISSUED', detail: 'Đơn thuốc đã phát hành, không thể xóa thuốc.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    mockPrescriptionItems.splice(idx, 1);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/follow-ups`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (user.roles.includes('DOCTOR')) {
      if (!enc || enc.doctorId !== user.doctorId) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền xem đề xuất tái khám.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return HttpResponse.json(mockFollowUpRecommendations.filter((f) => f.encounterId === enc.id));
    }
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockFollowUpRecommendations.filter((f) => f.encounterId === enc.id));
  }),

  http.post(`${base}/api/v1/clinical/encounters/:encounterId/follow-ups`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền tạo đề xuất tái khám.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as CreateFollowUpRequest;
    const created: FollowUpRecommendation = {
      followUpId: generateUuid(),
      encounterId: enc.id,
      recommendedDate: body.recommendedDate,
      recommendedAfterDays: body.recommendedAfterDays,
      specialtyId: body.specialtyId,
      specialtyName: body.specialtyName,
      instructions: body.instructions?.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    mockFollowUpRecommendations.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.patch(`${base}/api/v1/clinical/encounters/:encounterId/follow-ups/:followUpId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    const followUp = mockFollowUpRecommendations.find(
      (f) => f.followUpId === params.followUpId && f.encounterId === params.encounterId,
    );
    if (!enc || !followUp || !user.permissions.includes('encounter.update.assigned') || enc.doctorId !== user.doctorId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Không có quyền cập nhật tái khám.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as UpdateFollowUpRequest;
    Object.assign(followUp, body);
    return HttpResponse.json(followUp);
  }),

  http.get(`${base}/api/v1/slots/availability`, ({ request }) => {
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId');
    const branchId = url.searchParams.get('branchId');
    const specialtyId = url.searchParams.get('specialtyId');
    const single = url.searchParams.get('date');
    const fromDate =
      url.searchParams.get('fromDate') ?? single ?? new Date().toISOString().slice(0, 10);
    const toDate = url.searchParams.get('toDate') ?? single ?? fromDate;
    const page = Math.max(0, Number(url.searchParams.get('page') ?? '0'));
    const size = Number(url.searchParams.get('size') ?? '100');

    const doctors = mockDoctors.filter(
      (doc) =>
        (!doctorId || doc.id === doctorId) &&
        (!branchId || doc.branchIds.includes(branchId)) &&
        (!specialtyId || doc.specialtyIds.includes(specialtyId)),
    );

    // Contract: group open slots by (date, doctor); only OPEN slots with capacity > 0.
    const groups: SlotAvailabilityDto[] = [];
    for (const date of listDatesInclusive(fromDate, toDate)) {
      for (const doc of doctors) {
        const slots = buildMockSlots(doc.id, date)
          .filter((slot) => slot.status === 'AVAILABLE' && slot.remaining > 0)
          .map((slot) => ({
            slotId: slot.slotId,
            roomId: slot.roomId ?? null,
            startsAt: ictDateTimeUtc(date, slot.startTime),
            endsAt: ictDateTimeUtc(date, slot.endTime),
            remainingCapacity: slot.remaining,
          }));
        if (slots.length === 0) continue;
        groups.push({
          date,
          branchId: doc.branchIds[0] ?? '20000000-0000-4000-8000-000000000001',
          doctorId: doc.id,
          specialtyId: doc.specialtyIds[0] ?? null,
          slots,
        });
      }
    }

    const start = page * size;
    return HttpResponse.json({
      data: groups.slice(start, start + size),
      meta: pageMeta(page, size, groups.length),
      requestId: 'mock-req-slot-availability',
    });
  }),

  http.post(`${base}/api/v1/slot-reservations`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const idemKey = request.headers.get('idempotency-key');
    if (idemKey && mockIdempotencyCache.has(`res:${idemKey}`)) {
      return HttpResponse.json(
        { data: mockIdempotencyCache.get(`res:${idemKey}`), requestId: 'mock-req-res-idem' },
        { status: 201 },
      );
    }

    const body = (await request.json()) as CreateSlotReservationRequest;
    if (!body.slotId || !body.patientId) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Thiếu slotId hoặc patientId.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const scope = requireSelfOrStaffPatient(request.headers.get('authorization'), body.patientId);
    if (scope.error) return scope.error;

    const parsed = parseSlotId(body.slotId);
    const slots = parsed ? buildMockSlots(parsed.doctorId, parsed.date) : [];
    const slot = slots.find((s) => s.slotId === body.slotId);
    if (!parsed || !slot || slot.status !== 'AVAILABLE' || slot.remaining <= 0) {
      return HttpResponse.json(
        {
          status: 409,
          code: 'SLOT_ALREADY_BOOKED',
          detail: 'Khung giờ này vừa được đặt bởi người khác.',
        },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const reservation: SlotReservation = {
      reservationId: `res-${Date.now()}`,
      slotId: body.slotId,
      patientId: body.patientId,
      doctorId: parsed.doctorId,
      date: parsed.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      reservedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      status: 'HELD',
    };
    mockSlotReservations.push(reservation);
    if (idemKey) mockIdempotencyCache.set(`res:${idemKey}`, reservation);

    return HttpResponse.json(
      { data: reservation, requestId: 'mock-req-reservation-create' },
      { status: 201 },
    );
  }),

  http.post(
    `${base}/api/v1/slot-reservations/:reservationId/convert`,
    async ({ request, params }) => {
      const user = resolveUserFromToken(request.headers.get('authorization'));
      if (!user) {
        return HttpResponse.json(
          { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }

      const idemKey = request.headers.get('idempotency-key');
      if (idemKey && mockIdempotencyCache.has(`conv:${idemKey}`)) {
        return HttpResponse.json(
          {
            data: toAppointmentDto(mockIdempotencyCache.get(`conv:${idemKey}`) as Appointment),
            requestId: 'mock-req-conv-idem',
          },
          { status: 201 },
        );
      }

      const reservationId = String(params.reservationId);
      const reservation = mockSlotReservations.find((r) => r.reservationId === reservationId);
      if (!reservation) {
        return HttpResponse.json(
          { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy giữ chỗ.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (new Date(reservation.expiresAt).getTime() <= Date.now()) {
        return HttpResponse.json(
          { status: 409, code: 'RESERVATION_EXPIRED', detail: 'Giữ chỗ đã hết hạn.' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }

      const body = (await request.json().catch(() => ({}))) as ConvertSlotReservationRequest;
      const parsedSlot = parseSlotId(reservation.slotId);
      const slotInfo = parsedSlot
        ? buildMockSlots(parsedSlot.doctorId, parsedSlot.date).find(
            (s) => s.slotId === reservation.slotId,
          )
        : undefined;
      const doctorId = reservation.doctorId ?? parsedSlot?.doctorId ?? mockDoctors[0]!.id;
      const date = reservation.date ?? parsedSlot?.date ?? new Date().toISOString().slice(0, 10);
      const doc = mockDoctors.find((d) => d.id === doctorId);
      const appointment: Appointment = {
        id: `apt-${Date.now()}`,
        appointmentCode: `APT-${date.replaceAll('-', '')}-${String(mockAppointments.length + 1).padStart(4, '0')}`,
        patientId: reservation.patientId ?? user.patientId ?? '00000000-0000-4000-8000-000000000201',
        doctorId,
        doctorName: doc?.fullName ?? 'Bác sĩ',
        branchId: doc?.branchIds[0] ?? '20000000-0000-4000-8000-000000000001',
        roomId: slotInfo?.roomId ?? null,
        slotId: reservation.slotId,
        scheduledDate: date,
        startTime: reservation.startTime ?? slotInfo?.startTime ?? '08:00',
        endTime: reservation.endTime ?? slotInfo?.endTime ?? '08:30',
        source: 'ONLINE',
        reason: body.reason,
        status: 'CONFIRMED',
      };
      reservation.status = 'CONVERTED';
      mockAppointments.push(appointment);
      if (idemKey) mockIdempotencyCache.set(`conv:${idemKey}`, appointment);

      return HttpResponse.json(
        { data: toAppointmentDto(appointment), requestId: 'mock-req-reservation-convert' },
        { status: 201 },
      );
    },
  ),

  http.post(`${base}/api/v1/appointments`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const idemKey = request.headers.get('idempotency-key');
    if (idemKey && mockIdempotencyCache.has(`apt:${idemKey}`)) {
      return HttpResponse.json(
        {
          data: toAppointmentDto(mockIdempotencyCache.get(`apt:${idemKey}`) as Appointment),
          requestId: 'mock-req-apt-idem',
        },
        { status: 201 },
      );
    }

    const body = (await request.json()) as CreateAppointmentRequest;
    if (!body.slotId || !body.patientId) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Thiếu slotId hoặc patientId.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const scope = requireSelfOrStaffPatient(request.headers.get('authorization'), body.patientId);
    if (scope.error) return scope.error;

    const reservation = body.reservationId
      ? mockSlotReservations.find((r) => r.reservationId === body.reservationId)
      : undefined;
    if (
      body.reservationId &&
      (!reservation ||
        reservation.status !== 'HELD' ||
        new Date(reservation.expiresAt).getTime() <= Date.now() ||
        reservation.patientId !== body.patientId ||
        reservation.slotId !== body.slotId)
    ) {
      return HttpResponse.json(
        {
          status: 409,
          code: 'SLOT_NOT_AVAILABLE',
          detail: 'Giữ chỗ không còn hiệu lực cho khung giờ này.',
        },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const slotSource = reservation
      ? {
          doctorId: reservation.doctorId,
          date: reservation.date,
          startTime: reservation.startTime,
          endTime: reservation.endTime,
        }
      : (() => {
          const parsed = parseSlotId(body.slotId);
          if (!parsed) return null;
          const slot = buildMockSlots(parsed.doctorId, parsed.date).find(
            (s) => s.slotId === body.slotId,
          );
          if (!slot || slot.status !== 'AVAILABLE' || slot.remaining <= 0) return null;
          return {
            doctorId: slot.doctorId,
            date: slot.date,
            startTime: slot.startTime,
            endTime: slot.endTime,
          };
        })();

    if (!slotSource?.doctorId || !slotSource.date || !slotSource.startTime || !slotSource.endTime) {
      return HttpResponse.json(
        { status: 409, code: 'SLOT_NOT_AVAILABLE', detail: 'Khung giờ không còn khả dụng.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const doc = mockDoctors.find((d) => d.id === slotSource.doctorId);
    const branchId = doc?.branchIds[0] ?? '20000000-0000-4000-8000-000000000001';
    if (user.roles.includes('RECEPTIONIST') && user.branchId && branchId !== user.branchId) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Cơ sở ngoài phạm vi được phân công.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }

    const patient = mockPatientProfiles.find((p) => p.id === body.patientId);
    const sequence = String(mockAppointments.length + 1).padStart(4, '0');
    const appointment: Appointment = {
      id: `apt-${Date.now()}-${sequence}`,
      appointmentCode: `APT-${slotSource.date.replaceAll('-', '')}-${sequence}`,
      patientId: body.patientId,
      patientName: patient?.fullName,
      doctorId: slotSource.doctorId,
      doctorName: doc?.fullName ?? 'Bác sĩ',
      specialtyName: mockSpecialties.find((s) => s.id === doc?.specialtyIds[0])?.name,
      branchId,
      branchName: mockBranches.find((b) => b.id === branchId)?.name,
      scheduledDate: slotSource.date,
      startTime: slotSource.startTime,
      endTime: slotSource.endTime,
      source: body.source ?? 'ONLINE',
      reason: body.note,
      status: 'CONFIRMED',
    };
    if (reservation) {
      reservation.status = 'CONVERTED';
      reservation.appointmentId = appointment.id;
    }
    mockAppointments.push(appointment);
    if (idemKey) mockIdempotencyCache.set(`apt:${idemKey}`, appointment);
    return HttpResponse.json(
      { data: toAppointmentDto(appointment), requestId: 'mock-req-apt-create' },
      { status: 201 },
    );
  }),

  // --- Admin IAM (F022 — #84) ---
  http.get(`${base}/api/v1/admin/users`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json(
        { status: 403, code: 'FORBIDDEN', detail: 'Yêu cầu quyền account.manage trong scope GLOBAL.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const roleCode = (url.searchParams.get('roleCode') ?? '').trim().toUpperCase();
    const status = (url.searchParams.get('status') ?? '').trim().toUpperCase();

    const filtered = mockIamUsers.filter((item) => {
      if (keyword) {
        const hay = `${item.email} ${item.fullName} ${item.username} ${item.userId}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      if (roleCode && !item.roles.includes(roleCode as IamUserRecord['roles'][number])) return false;
      if (status && item.status !== status) return false;
      return true;
    });

    const { page, size } = readPageParams(url);
    const start = page * size;
    return HttpResponse.json({
      data: {
        items: filtered.slice(start, start + size),
        page,
        pageSize: size,
        total: filtered.length,
      },
      requestId: 'mock-req-iam-users',
    });
  }),

  http.post(`${base}/api/v1/admin/users`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as {
      username: string;
      email?: string;
      phone?: string;
      status?: IamUserStatus;
      password?: string;
      roleIds?: string[];
    };
    if (!body.username?.trim() || (!body.email?.trim() && !body.phone?.trim())) {
      return HttpResponse.json(
        { status: 422, code: 'CONTACT_REQUIRED', detail: 'Provide an email address or phone number.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (body.status === 'ACTIVE' && (!body.password || body.password.length < 10)) {
      return HttpResponse.json(
        { status: 422, code: 'PASSWORD_REQUIRED', detail: 'An active account must have an initial password.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const roleCodes = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const;
    const scopeByRole: Record<string, IamUserRecord['dataScope']> = {
      ADMIN: 'GLOBAL',
      DOCTOR: 'ASSIGNED',
      RECEPTIONIST: 'BRANCH',
      PATIENT: 'SELF',
    };
    const roles = roleCodes.filter((_, i) =>
      (body.roleIds ?? []).includes(`00000000-0000-4000-8000-00000000020${i + 1}`),
    );
    const created: IamUserRecord = {
      userId: `USR-${String(Date.now()).slice(-6)}`,
      username: body.username.trim().toLowerCase(),
      email: body.email?.trim().toLowerCase() ?? '',
      fullName: body.username.trim(),
      phone: body.phone?.trim() ?? null,
      roles: [...roles],
      dataScope: scopeByRole[roles[0] ?? 'PATIENT'] ?? 'SELF',
      permissions: [
        ...new Set(
          Object.values(mockUsersByEmail)
            .filter((u) => roles.some((r) => u.roles.includes(r)))
            .flatMap((u) => u.permissions),
        ),
      ],
      status: body.status ?? 'PENDING',
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    mockIamUsers.unshift(created);
    mockIdentityAuditLogs.unshift({
      id: `AUD-IAM-${Date.now()}`,
      occurredAt: created.createdAt,
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: created.userId,
      targetEmail: created.email,
      action: 'ADMIN_USER_CREATED' as unknown as IdentityAuditLog['action'],
      detail: `Tạo tài khoản IAM ${created.username} (${created.status})`,
    });
    return HttpResponse.json(
      { data: created, requestId: 'mock-req-iam-create' },
      { status: 201 },
    );
  }),

  http.patch(`${base}/api/v1/admin/users/:userId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const target = mockIamUsers.find((u) => u.userId === String(params.userId));
    if (!target) {
      return HttpResponse.json(
        { status: 404, code: 'USER_NOT_FOUND', detail: 'Không tìm thấy tài khoản IAM.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as {
      username?: string;
      email?: string;
      phone?: string;
      password?: string;
    };
    if (body.password !== undefined && body.password.length < 10) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Mật khẩu tối thiểu 10 ký tự.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (body.username !== undefined) target.username = body.username.trim().toLowerCase();
    if (body.email !== undefined) target.email = body.email.trim().toLowerCase();
    if (body.phone !== undefined) target.phone = body.phone;
    target.updatedAt = new Date().toISOString();
    if (body.password) {
      mockIamSessions
        .filter((s) => s.userId === target.userId)
        .forEach((s) => {
          s.status = 'REVOKED';
        });
      mockIdentityAuditLogs.unshift({
        id: `AUD-IAM-${Date.now()}`,
        occurredAt: target.updatedAt,
        actorUserId: user.id,
        actorEmail: user.email,
        targetUserId: target.userId,
        targetEmail: target.email,
        action: 'ADMIN_USER_UPDATED' as unknown as IdentityAuditLog['action'],
        detail: 'Đặt lại mật khẩu tài khoản (quản trị viên)',
      });
    }
    return HttpResponse.json({ data: target, requestId: 'mock-req-iam-update' });
  }),

  http.get(`${base}/api/v1/admin/users/:userId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const found = mockIamUsers.find((u) => u.userId === String(params.userId));
    if (!found) {
      return HttpResponse.json(
        { status: 404, code: 'USER_NOT_FOUND', detail: 'Không tìm thấy tài khoản IAM.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json({ data: found, requestId: 'mock-req-iam-user' });
  }),

  http.patch(`${base}/api/v1/admin/users/:userId/status`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const target = mockIamUsers.find((u) => u.userId === String(params.userId));
    if (!target) {
      return HttpResponse.json(
        { status: 404, code: 'USER_NOT_FOUND', detail: 'Không tìm thấy tài khoản IAM.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as { status: IamUserStatus; reason?: string };
    target.status = body.status;
    target.updatedAt = new Date().toISOString();
    mockIdentityAuditLogs.unshift({
      id: `AUD-IAM-${Date.now()}`,
      occurredAt: target.updatedAt,
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: target.userId,
      targetEmail: target.email,
      action: 'SET_USER_STATUS',
      detail: `Đổi trạng thái tài khoản sang ${body.status}${body.reason ? ` (${body.reason})` : ''}`,
    });
    return HttpResponse.json({ data: target, requestId: 'mock-req-iam-status' });
  }),

  http.put(`${base}/api/v1/admin/users/:userId/roles`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const target = mockIamUsers.find((u) => u.userId === String(params.userId));
    if (!target) {
      return HttpResponse.json(
        { status: 404, code: 'USER_NOT_FOUND', detail: 'Không tìm thấy tài khoản IAM.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as { roleIds: string[] };
    const roleCodes = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT'] as const;
    const scopeByRole: Record<string, IamUserRecord['dataScope']> = {
      ADMIN: 'GLOBAL',
      DOCTOR: 'ASSIGNED',
      RECEPTIONIST: 'BRANCH',
      PATIENT: 'SELF',
    };
    const nextRoles = roleCodes.filter((_, i) =>
      body.roleIds.includes(`00000000-0000-4000-8000-00000000020${i + 1}`),
    );
    target.roles = [...nextRoles];
    target.dataScope = scopeByRole[nextRoles[0] ?? 'PATIENT'] ?? 'SELF';
    target.permissions = [
      ...new Set(
        Object.values(mockUsersByEmail)
          .filter((u) => nextRoles.some((r) => u.roles.includes(r)))
          .flatMap((u) => u.permissions),
      ),
    ];
    target.updatedAt = new Date().toISOString();
    mockIamSessions
      .filter((s) => s.userId === target.userId)
      .forEach((s) => {
        s.status = 'REVOKED';
      });
    mockIdentityAuditLogs.unshift({
      id: `AUD-IAM-${Date.now()}`,
      occurredAt: target.updatedAt,
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: target.userId,
      targetEmail: target.email,
      action: 'ADMIN_USER_ROLES_REPLACED' as unknown as IdentityAuditLog['action'],
      detail: `Thay vai trò tài khoản sang ${nextRoles.join(', ')}`,
    });
    return HttpResponse.json({ data: { updated: true }, requestId: 'mock-req-iam-roles' });
  }),

  http.put(`${base}/api/v1/admin/users/:userId/data-scopes`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const target = mockIamUsers.find((u) => u.userId === String(params.userId));
    if (!target) {
      return HttpResponse.json(
        { status: 404, code: 'USER_NOT_FOUND', detail: 'Không tìm thấy tài khoản IAM.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const body = (await request.json()) as {
      assignments: { roleId: string; scopeType: IamUserRecord['dataScope']; scopeId?: string | null }[];
    };
    const first = body.assignments[0];
    if (!first || ((first.scopeType === 'BRANCH' || first.scopeType === 'ASSIGNED') && !first.scopeId)) {
      return HttpResponse.json(
        { status: 422, code: 'SCOPE_ID_REQUIRED', detail: 'BRANCH/ASSIGNED scope requires a real scopeId.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    target.dataScope = first.scopeType;
    target.updatedAt = new Date().toISOString();
    mockIamSessions
      .filter((s) => s.userId === target.userId)
      .forEach((s) => {
        s.status = 'REVOKED';
      });
    mockIdentityAuditLogs.unshift({
      id: `AUD-IAM-${Date.now()}`,
      occurredAt: target.updatedAt,
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: target.userId,
      targetEmail: target.email,
      action: 'ADMIN_USER_SCOPES_REPLACED' as unknown as IdentityAuditLog['action'],
      detail: `Thay data scope tài khoản sang ${first.scopeType}`,
    });
    return HttpResponse.json({ data: { updated: true }, requestId: 'mock-req-iam-scopes' });
  }),

  http.get(`${base}/api/v1/admin/users/:userId/sessions`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const items = mockIamSessions.filter(
      (s) => s.userId === String(params.userId) && s.status === 'ACTIVE',
    );
    return HttpResponse.json({
      data: { items, page: 0, pageSize: 50, total: items.length },
      requestId: 'mock-req-iam-sessions',
    });
  }),

  http.delete(`${base}/api/v1/admin/sessions/:sessionId`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('account.manage') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const session = mockIamSessions.find((s) => s.sessionId === String(params.sessionId));
    if (!session || session.status === 'REVOKED') {
      return HttpResponse.json(
        { status: 404, code: 'SESSION_NOT_FOUND', detail: 'Không tìm thấy phiên đăng nhập.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    session.status = 'REVOKED';
    const targetUser = mockIamUsers.find((u) => u.userId === session.userId);
    mockIdentityAuditLogs.unshift({
      id: `AUD-IAM-${Date.now()}`,
      occurredAt: new Date().toISOString(),
      actorUserId: user.id,
      actorEmail: user.email,
      targetUserId: session.userId,
      targetEmail: targetUser?.email,
      action: 'REVOKE_SESSION',
      detail: `Thu hồi phiên ${session.sessionId} (${session.clientLabel})`,
    });
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(`${base}/api/v1/admin/identity-audit-logs`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    }
    if (!user.roles.includes('ADMIN') || (!user.permissions.includes('audit.identity.read') && !user.permissions.includes('identity.admin'))) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const url = new URL(request.url);
    const userIdFilter = (url.searchParams.get('userId') ?? '').trim().toLowerCase();
    const actionFilter = (url.searchParams.get('action') ?? '').trim().toUpperCase();
    const fromFilter = (url.searchParams.get('from') ?? '').trim();
    const toFilter = (url.searchParams.get('to') ?? '').trim();

    const filtered = mockIdentityAuditLogs.filter((log) => {
      if (userIdFilter) {
        const hay = `${log.actorUserId} ${log.actorEmail} ${log.targetUserId ?? ''} ${log.targetEmail ?? ''}`.toLowerCase();
        if (!hay.includes(userIdFilter)) return false;
      }
      if (actionFilter && log.action !== actionFilter) return false;
      const logDate = log.occurredAt.slice(0, 10);
      if (fromFilter && logDate < fromFilter) return false;
      if (toFilter && logDate > toFilter) return false;
      return true;
    });

    return HttpResponse.json({
      data: { items: filtered, page: 0, pageSize: 50, total: filtered.length },
      requestId: 'mock-req-iam-audit',
    });
  }),

  // --- Admin Booking & Queue Policies (#87) ---
  http.get(`${base}/api/v1/admin/booking-policy`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (
      !user.roles.includes('ADMIN') ||
      !user.permissions.includes('booking_policy.manage')
    ) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({ data: mockBookingPolicy, requestId: 'mock-req-booking-policy' });
  }),

  http.put(`${base}/api/v1/admin/booking-policy`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (
      !user.roles.includes('ADMIN') ||
      !user.permissions.includes('booking_policy.manage')
    ) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as UpdateBookingPolicyRequest;
    if (
      body.maxAdvanceBookingDays < 1 ||
      body.maxAdvanceBookingDays > 365 ||
      body.defaultSlotDurationMinutes < 5 ||
      body.defaultSlotCapacity < 1
    ) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'VALIDATION_ERROR',
          detail: 'Giá trị chính sách đặt lịch nằm ngoài ngưỡng cho phép.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    Object.assign(mockBookingPolicy, body, {
      version: (mockBookingPolicy.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    });
    return HttpResponse.json({ data: mockBookingPolicy, requestId: 'mock-req-booking-policy-put' });
  }),

  http.get(`${base}/api/v1/admin/queue-policy`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (
      !user.roles.includes('ADMIN') ||
      !user.permissions.includes('queue.policy.manage')
    ) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({ data: mockQueuePolicy, requestId: 'mock-req-queue-policy' });
  }),

  http.put(`${base}/api/v1/admin/queue-policy`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (
      !user.roles.includes('ADMIN') ||
      !user.permissions.includes('queue.policy.manage')
    ) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as UpdateQueuePolicyRequest;
    if (
      body.gracePeriodMinutes < 0 ||
      body.gracePeriodMinutes > 120 ||
      !(body.onTimePriorityScore > body.latePriorityScore && body.latePriorityScore > body.walkInPriorityScore)
    ) {
      return HttpResponse.json(
        {
          status: 422,
          code: 'VALIDATION_ERROR',
          detail: 'Phải thỏa điều kiện: Điểm đúng giờ > Điểm đến trễ > Điểm walk-in.',
        },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    Object.assign(mockQueuePolicy, body, {
      version: (mockQueuePolicy.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    });
    return HttpResponse.json({ data: mockQueuePolicy, requestId: 'mock-req-queue-policy-put' });
  }),

  // --- Admin Notifications & Reminders (#88) ---
  http.get(`${base}/api/v1/admin/notification-channels`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({
      items: mockNotificationChannels,
      page: 1,
      pageSize: 50,
      total: mockNotificationChannels.length,
    });
  }),

  http.post(`${base}/api/v1/admin/notification-channels`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as {
      channelCode?: string;
      channelType?: NotificationChannelType;
      displayName?: string;
      name?: string;
      providerName?: string | null;
      providerLabel?: string;
      isActive?: boolean;
      enabled?: boolean;
    };
    const channelType = body.channelType ?? (body.channelCode as NotificationChannelType | undefined) ?? 'EMAIL';
    const enabled = body.enabled ?? body.isActive ?? true;
    const created: NotificationChannelConfig = {
      notificationChannelId: `ch-${Date.now()}`,
      channelType,
      name: body.name ?? body.displayName ?? channelType,
      providerLabel: body.providerLabel ?? body.providerName ?? '',
      enabled,
      status: enabled ? 'ACTIVE' : 'INACTIVE',
    };
    mockNotificationChannels.push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-ch-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/admin/notification-channels/:notificationChannelId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const ch = mockNotificationChannels.find((c) => c.notificationChannelId === params.notificationChannelId);
    if (!ch) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<NotificationChannelConfig> & { isActive?: boolean };
    if (body.isActive !== undefined) {
      ch.enabled = body.isActive;
      ch.status = body.isActive ? 'ACTIVE' : 'INACTIVE';
      mockNotificationAuditLogs.unshift({
        id: `AUD-NOTIF-${Date.now()}`,
        occurredAt: new Date().toISOString(),
        actorUserId: user.id,
        actorEmail: user.email,
        action: body.isActive ? 'ENABLE_CHANNEL' : 'DISABLE_CHANNEL',
        channelType: ch.channelType,
        detail: `${body.isActive ? 'Bật' : 'Tắt'} kênh ${ch.name}`,
      });
    } else {
      Object.assign(ch, body);
    }
    return HttpResponse.json({ data: ch, requestId: 'mock-req-ch-patch' });
  }),

  http.get(`${base}/api/v1/admin/notification-templates`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({
      items: mockNotificationTemplates,
      page: 1,
      pageSize: 50,
      total: mockNotificationTemplates.length,
    });
  }),

  http.post(`${base}/api/v1/admin/notification-templates`, async ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await request.json()) as Omit<NotificationTemplateConfig, 'notificationTemplateId' | 'status'>;
    const created: NotificationTemplateConfig = {
      ...body,
      notificationTemplateId: `tpl-${Date.now()}`,
      variables: body.variables ?? ['{{patientName}}', '{{appointmentTime}}'],
      status: 'ACTIVE',
    };
    mockNotificationTemplates.push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-tpl-create' }, { status: 201 });
  }),

  http.patch(`${base}/api/v1/admin/notification-templates/:notificationTemplateId`, async ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const tpl = mockNotificationTemplates.find((t) => t.notificationTemplateId === params.notificationTemplateId);
    if (!tpl) return HttpResponse.json({ status: 404, code: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    const body = (await request.json()) as Partial<NotificationTemplateConfig> & { isActive?: boolean };
    if (body.isActive !== undefined) {
      tpl.status = body.isActive ? 'ACTIVE' : 'INACTIVE';
      mockNotificationAuditLogs.unshift({
        id: `AUD-NOTIF-${Date.now()}`,
        occurredAt: new Date().toISOString(),
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'CHANGE_TEMPLATE_STATUS',
        channelType: tpl.channelType,
        templateCode: tpl.code,
        detail: `Đổi trạng thái template ${tpl.code} sang ${tpl.status}`,
      });
    } else {
      Object.assign(tpl, body);
      mockNotificationAuditLogs.unshift({
        id: `AUD-NOTIF-${Date.now()}`,
        occurredAt: new Date().toISOString(),
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'UPDATE_TEMPLATE',
        channelType: tpl.channelType,
        templateCode: tpl.code,
        detail: `Cập nhật template ${tpl.name}`,
      });
    }
    return HttpResponse.json({ data: tpl, requestId: 'mock-req-tpl-patch' });
  }),

  http.get(`${base}/api/v1/admin/reminder/jobs`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({
      items: mockReminderJobs,
      page: 1,
      pageSize: 50,
      total: mockReminderJobs.length,
    });
  }),

  http.get(`${base}/api/v1/admin/reminder/jobs/:reminderJobId/attempts`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const items = mockReminderAttempts.filter((a) => a.reminderJobId === params.reminderJobId);
    return HttpResponse.json({ items, page: 1, pageSize: 50, total: items.length });
  }),

  http.get(`${base}/api/v1/admin/notification-delivery-logs`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const appointmentId = url.searchParams.get('appointmentId');
    const items = mockDeliveryLogs.filter((d) => {
      const rec = d as unknown as { status?: string; appointmentId?: string };
      if (status && rec.status !== status) return false;
      if (appointmentId && rec.appointmentId !== appointmentId) return false;
      return true;
    });
    return HttpResponse.json({ items, page: 1, pageSize: 50, total: items.length });
  }),

  http.get(`${base}/api/v1/statistics/patients`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({
      data: [
        { profileStatus: 'ACTIVE', patientCount: 12 },
        { profileStatus: 'INACTIVE', patientCount: 2 },
      ],
      requestId: 'mock-req-stats-patients',
    });
  }),

  http.get(`${base}/api/v1/statistics/appointments/daily`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const data = [
      {
        date: '2030-01-05',
        branchId: '20000000-0000-4000-8000-000000000001',
        totalAppointments: 2,
        byStatus: { CONFIRMED: 1, PENDING: 1 },
      },
    ];
    return HttpResponse.json({
      data,
      meta: { page: 0, size: 20, totalElements: data.length, totalPages: 1 },
      requestId: 'mock-req-stats-appointments-daily',
    });
  }),

  http.get(`${base}/api/v1/statistics/queues/daily`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const data = [
      {
        date: '2030-01-05',
        branchId: '20000000-0000-4000-8000-000000000001',
        totalTickets: 4,
        completedTickets: 1,
        noShowTickets: 1,
        averageWaitMinutes: 20,
      },
    ];
    return HttpResponse.json({
      data,
      meta: { page: 0, size: 20, totalElements: data.length, totalPages: 1 },
      requestId: 'mock-req-stats-queues-daily',
    });
  }),

  http.get(`${base}/api/v1/statistics/queues/no-shows`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const data = [
      {
        date: '2030-01-05',
        branchId: '20000000-0000-4000-8000-000000000001',
        doctorId: '40000000-0000-4000-8000-000000000001',
        appointmentCount: 2,
        noShowCount: 1,
        noShowRate: 0.5,
      },
    ];
    return HttpResponse.json({
      data,
      meta: { page: 0, size: 20, totalElements: data.length, totalPages: 1 },
      requestId: 'mock-req-stats-no-shows',
    });
  }),

  http.get(`${base}/api/v1/statistics/queues/wait-times`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({
      data: {
        fromDate: '2030-01-01',
        toDate: '2030-01-31',
        branchId: null,
        ticketsSampled: 2,
        averageWaitMinutes: 20,
        p50WaitMinutes: 20,
        p90WaitMinutes: 28,
        averageServiceMinutes: 20,
      },
      requestId: 'mock-req-stats-wait-times',
    });
  }),

  http.get(`${base}/api/v1/statistics/clinical/completed-by-doctor`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    return HttpResponse.json({
      data: {
        items: [
          {
            doctorId: '40000000-0000-4000-8000-000000000001',
            specialtyId: '30000000-0000-4000-8000-000000000001',
            completedCount: 3,
          },
        ],
        total: 1,
      },
      requestId: 'mock-req-stats-completed-by-doctor',
    });
  }),

  http.get(`${base}/api/v1/admin/notification-audit-logs`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') || !user.permissions.includes('notification.admin')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const url = new URL(request.url);
    const channelType = (url.searchParams.get('channelType') ?? '').trim();
    const templateCode = (url.searchParams.get('templateCode') ?? '').trim().toLowerCase();
    const from = (url.searchParams.get('from') ?? '').trim();
    const to = (url.searchParams.get('to') ?? '').trim();
    const items = mockNotificationAuditLogs.filter((log) => {
      if (channelType && log.channelType !== channelType) return false;
      if (templateCode && !(log.templateCode ?? '').toLowerCase().includes(templateCode)) return false;
      const d = log.occurredAt.slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
    return HttpResponse.json({ items, page: 1, pageSize: 50, total: items.length });
  }),

  // --- Cross-service Audit Logs (F111 — #89) ---
  http.get(`${base}/api/v1/provider/audit-logs`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') && !user.roles.includes('RECEPTIONIST')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const url = new URL(request.url);
    const actor = (url.searchParams.get('actor') ?? '').trim().toLowerCase();
    const action = (url.searchParams.get('action') ?? '').trim().toUpperCase();
    const from = (url.searchParams.get('from') ?? '').trim();
    const to = (url.searchParams.get('to') ?? '').trim();
    const filtered: ServiceAuditLogEntry[] = mockProviderAuditLogsSeed.filter((log) => {
      if (user.roles.includes('RECEPTIONIST') && user.branchId && log.branchId && log.branchId !== user.branchId) {
        return false;
      }
      if (actor && !log.actorLabel.toLowerCase().includes(actor) && !log.actorUserId.toLowerCase().includes(actor)) {
        return false;
      }
      if (action && !log.action.toUpperCase().includes(action)) return false;
      const d = log.occurredAt.slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
    return HttpResponse.json(paginate(filtered, readPageParams(url)));
  }),

  http.get(`${base}/api/v1/patients/:patientId/audit-logs`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') && !user.roles.includes('RECEPTIONIST')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const url = new URL(request.url);
    const actor = (url.searchParams.get('actor') ?? '').trim().toLowerCase();
    const action = (url.searchParams.get('action') ?? '').trim().toUpperCase();
    const filtered = mockPatientAuditLogsSeed.filter((log) => {
      if (log.resourceId && log.resourceId !== params.patientId) return false;
      if (user.roles.includes('RECEPTIONIST') && user.branchId && log.branchId && log.branchId !== user.branchId) {
        return false;
      }
      if (actor && !log.actorLabel.toLowerCase().includes(actor)) return false;
      if (action && !log.action.toUpperCase().includes(action)) return false;
      return true;
    });
    return HttpResponse.json(paginate(filtered, readPageParams(url)));
  }),

  http.get(`${base}/api/v1/admin/scheduling-audit-logs`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.roles.includes('ADMIN') && !user.roles.includes('RECEPTIONIST')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const url = new URL(request.url);
    const actor = (url.searchParams.get('actor') ?? '').trim().toLowerCase();
    const action = (url.searchParams.get('action') ?? '').trim().toUpperCase();
    const from = (url.searchParams.get('from') ?? '').trim();
    const to = (url.searchParams.get('to') ?? '').trim();
    const filtered = mockSchedulingAuditLogsSeed.filter((log) => {
      if (user.roles.includes('RECEPTIONIST') && user.branchId && log.branchId && log.branchId !== user.branchId) {
        return false;
      }
      if (actor && !log.actorLabel.toLowerCase().includes(actor)) return false;
      if (action && !log.action.toUpperCase().includes(action)) return false;
      const d = log.occurredAt.slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
    return HttpResponse.json(paginate(filtered, readPageParams(url)));
  }),

  // --- Schedule Affected Appointments (#191 / #120) ---
  http.get(`${base}/api/v1/affected-appointments`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.permissions.includes('appointment.read.all')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const isAdmin = user.roles.includes('ADMIN');
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    if (!isAdmin) {
      if (!user.branchId || (branchId && branchId !== user.branchId)) {
        return HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Ngoài phạm vi cơ sở được phân công.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
    }
    const doctorId = url.searchParams.get('doctorId');
    const resolvedParam = url.searchParams.get('resolved');
    const fromDate = url.searchParams.get('fromDate') ?? '';
    const toDate = url.searchParams.get('toDate') ?? '';
    if (fromDate && toDate && toDate < fromDate) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'toDate không được trước fromDate.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const sort = url.searchParams.get('sort') ?? 'detectedAt,desc';

    const filtered = mockAffectedAppointments
      .filter((item) => {
        if (!isAdmin && user.branchId && item.branchId !== user.branchId) return false;
        if (branchId && item.branchId !== branchId) return false;
        if (doctorId && item.doctorId !== doctorId) return false;
        if (resolvedParam === 'true' && item.resolvedAt === null) return false;
        if (resolvedParam === 'false' && item.resolvedAt !== null) return false;
        const scheduledIctDate = ictDateOf(item.scheduledAt);
        if (fromDate && scheduledIctDate < fromDate) return false;
        if (toDate && scheduledIctDate > toDate) return false;
        return true;
      })
      .sort((a, b) =>
        sort === 'detectedAt,asc'
          ? a.detectedAt.localeCompare(b.detectedAt)
          : b.detectedAt.localeCompare(a.detectedAt),
      );

    const { page, size } = readPageParams(url);
    const start = page * size;
    const totalElements = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalElements / size));
    return HttpResponse.json({
      data: filtered.slice(start, start + size),
      meta: {
        page,
        size,
        totalElements,
        totalPages,
      },
      requestId: 'mock-req-affected-list',
    });
  }),

  http.post(`${base}/api/v1/affected-appointments/:affectedId/resolve`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) return HttpResponse.json({ status: 401, code: 'UNAUTHORIZED' }, { status: 401 });
    if (!user.permissions.includes('appointment.manage')) {
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    }
    const isAdmin = user.roles.includes('ADMIN');
    const row = mockAffectedAppointments.find((item) => item.affectedId === String(params.affectedId));
    if (!row || (!isAdmin && row.branchId !== user.branchId)) {
      return HttpResponse.json(
        { status: 404, code: 'NOT_FOUND', detail: 'Không tìm thấy lịch hẹn bị ảnh hưởng.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (row.resolvedAt === null) {
      row.resolvedAt = new Date().toISOString();
    }
    return HttpResponse.json({ data: row, requestId: 'mock-req-affected-resolve' });
  }),
];
