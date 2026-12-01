import { http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import type {
  Appointment,
  CancelAppointmentRequest,
  ConvertSlotReservationRequest,
  CreateAppointmentRequest,
  CreatePatientRequest,
  CreateSlotReservationRequest,
  CurrentUser,
  LoginRequest,
  PatientProfile,
  RefreshRequest,
  RegisterRequest,
  RescheduleAppointmentRequest,
  SlotAvailabilityItem,
  SlotReservation,
  UpdateNotificationPreferencesRequest,
  UpdatePatientRequest,
  UpsertEmergencyContactRequest,
  UpsertPatientAddressRequest,
  UpsertPatientContactRequest,
} from '@/api/types';
import {
  makeMockTokensForEmail,
  mockCurrentUser,
  mockUsersByEmail,
} from '@/mocks/fixtures/auth';
import {
  buildMockDoctorSchedules,
  mockBranches,
  mockDoctors,
  mockDoctorSpecialties,
  mockHospitals,
  mockMedicalServices,
  mockSpecialties,
} from '@/mocks/fixtures/catalog';
import {
  mockAppointmentHistory,
  mockAppointments,
  mockEmergencyContacts,
  mockEncounterDiagnoses,
  mockFollowUpRecommendations,
  mockNotificationPreferences,
  mockNotifications,
  mockPatientAddresses,
  mockPatientContacts,
  mockPatientProfiles,
  mockPrescriptionItems,
  mockPrescriptions,
  mockPublishedEncounters,
  mockQueueTickets,
  mockTestOrderItems,
  mockTestOrders,
  mockTestResults,
} from '@/mocks/fixtures/patientDashboard';

const base = env.VITE_API_BASE_URL;

function mockApiPage<T>(data: T[], page = 0, size = 20) {
  return {
    data: data.slice(page * size, (page + 1) * size),
    meta: { page, size, totalElements: data.length, totalPages: Math.ceil(data.length / size) },
  };
}

function mockProviderPage<T>(request: Request, data: T[]) {
  const query = new URL(request.url).searchParams;
  return HttpResponse.json(mockApiPage(
    data,
    Number(query.get('page') ?? 0),
    Number(query.get('size') ?? 20),
  ));
}

function specialtyDto({ id, code, name, description, status }: (typeof mockSpecialties)[number]) {
  return { specialtyId: id, specialtyCode: code, specialtyName: name, description, status };
}

function doctorDto(doctor: (typeof mockDoctors)[number]) {
  return {
    doctorId: doctor.id,
    doctorCode: doctor.id,
    firstName: doctor.fullName.split(' ').at(-1) ?? doctor.fullName,
    lastName: doctor.fullName.split(' ').slice(0, -1).join(' '),
    displayName: doctor.fullName,
    academicTitle: doctor.title,
    biography: doctor.bio,
    workStatus: doctor.status,
  };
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
const mockIdempotencyCache = new Map<string, Appointment | SlotReservation | PatientProfile>();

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
  return [
    {
      slotId: `slot-${doctorId}-${date}-0800`,
      doctorId,
      branchId,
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
      date,
      startTime: '09:00',
      endTime: '09:30',
      remaining: 0,
      status: 'BOOKED',
      priceVnd: 250000,
    },
  ];
}

/**
 * MSW handlers strictly for MUST/SHOULD endpoints.
 * OUT / deferred features (F004 forgot/reset password, F007, F008, F039, F098–F105, F112) MUST NOT be mocked here.
 */
export const handlers = [
  http.post(`${base}/api/v1/auth/login`, async ({ request }) => {
    const body = (await request.json()) as LoginRequest;
    const email = body.email.trim().toLowerCase();

    if (body.password === 'wrong-password' || !mockUsersByEmail[email]) {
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
    const body = (await request.json()) as RegisterRequest;
    const email = body.email.trim().toLowerCase();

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
    return mockProviderPage(request, mockHospitals.filter((h) => h.status === 'ACTIVE')
      .map(({ id, code, name, status }) => ({
        hospitalId: id, hospitalCode: code, hospitalName: name, status,
      })));
  }),

  http.get(`${base}/api/v1/provider/branches`, ({ request }) => {
    const url = new URL(request.url);
    const hospitalId = url.searchParams.get('hospitalId');
    const keyword = url.searchParams.get('keyword')?.toLowerCase();
    const province = url.searchParams.get('province')?.toLowerCase();
    const district = url.searchParams.get('district')?.toLowerCase();
    const items = mockBranches.filter(
      (branch) =>
        branch.status === 'ACTIVE' &&
        (!hospitalId || branch.hospitalId === hospitalId) &&
        (!keyword || [branch.code, branch.name].some((value) => value.toLowerCase().includes(keyword))) &&
        (!province || branch.province.toLowerCase() === province) &&
        (!district || branch.district.toLowerCase() === district),
    );
    return mockProviderPage(request, items.map(({ id, code, name, address, ...branch }) => ({
      ...branch, branchId: id, branchCode: code, branchName: name, addressLine: address,
      country: 'VN', openingHours: {},
    })));
  }),

  http.get(`${base}/api/v1/provider/specialties`, ({ request }) => {
    const url = new URL(request.url);
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockSpecialties.filter(
      (s) =>
        s.status === 'ACTIVE' &&
        (!keyword ||
          s.name.toLowerCase().includes(keyword) ||
          s.code.toLowerCase().includes(keyword)),
    );
    return mockProviderPage(request, items.map(specialtyDto));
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
    return HttpResponse.json({ data: specialtyDto(item), requestId: 'mock-req-specialty' });
  }),

  http.get(`${base}/api/v1/provider/doctors`, ({ request }) => {
    const url = new URL(request.url);
    const branchId = url.searchParams.get('branchId');
    const specialtyId = url.searchParams.get('specialtyId');
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();

    const items = mockDoctors.filter(
      (d) =>
        d.status === 'ACTIVE' &&
        (!branchId || d.branchIds.includes(branchId)) &&
        (!specialtyId || d.specialtyIds.includes(specialtyId)) &&
        (!keyword ||
          d.fullName.toLowerCase().includes(keyword) ||
          (d.title ?? '').toLowerCase().includes(keyword)),
    );
    return mockProviderPage(request, items.map(doctorDto));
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
    return HttpResponse.json({ data: doctorDto(item), requestId: 'mock-req-doctor' });
  }),

  http.get(`${base}/api/v1/provider/doctors/:doctorId/specialties`, ({ params }) => {
    const items = mockDoctorSpecialties.filter((item) => item.doctorId === params.doctorId);
    return HttpResponse.json({
      data: items,
      meta: { page: 0, size: items.length, totalElements: items.length, totalPages: items.length ? 1 : 0 },
    });
  }),

  http.get(`${base}/api/v1/provider/doctor-schedules`, ({ request }) => {
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId') ?? '';
    const branchId = url.searchParams.get('branchId');
    const status = url.searchParams.get('status');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const items = buildMockDoctorSchedules(doctorId).filter(
      (schedule) =>
        (!branchId || schedule.branchId === branchId) &&
        (!status || schedule.status === status) &&
        (!from || schedule.startsAt >= from) &&
        (!to || schedule.endsAt <= to),
    );
    return mockProviderPage(request, items);
  }),

  http.get(`${base}/api/v1/provider/medical-services`, ({ request }) => {
    const url = new URL(request.url);
    const specialtyId = url.searchParams.get('specialtyId');
    const branchId = url.searchParams.get('branchId');
    const keyword = url.searchParams.get('keyword')?.toLowerCase();
    if (branchId && !mockBranches.some((branch) => branch.id === branchId && branch.status === 'ACTIVE')) {
      return mockProviderPage(request, []);
    }
    const items = mockMedicalServices.filter(
      (m) =>
        m.status === 'ACTIVE' &&
        (!specialtyId || m.specialtyId === specialtyId) &&
        (!keyword || [m.code, m.name].some((value) => value.toLowerCase().includes(keyword))),
    );
    return mockProviderPage(request, items.map(({ id, code, name, durationMinutes, ...service }) => ({
      ...service, medicalServiceId: id, serviceCode: code, serviceName: name,
      defaultDurationMinutes: durationMinutes, serviceType: 'CONSULTATION',
    })));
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
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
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
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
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

    const body = (await request.json()) as CreatePatientRequest;
    if (!body.fullName?.trim() || !body.phone?.trim() || !body.dateOfBirth?.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Vui lòng nhập đầy đủ họ tên, ngày sinh và số điện thoại.' },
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
      fullName: body.fullName.trim(),
      dateOfBirth: body.dateOfBirth,
      gender: body.gender ?? 'OTHER',
      phone: body.phone.trim(),
      address: body.address?.trim() || undefined,
      status: 'ACTIVE',
    };
    mockPatientProfiles.unshift(created);
    if (idempKey) {
      mockIdempotencyCache.set(`patient:${idempKey}`, created);
    }
    return HttpResponse.json({ data: created, requestId: 'mock-req-patient-create' }, { status: 201 });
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

    const body = (await request.json()) as UpdatePatientRequest;
    const profile = mockPatientProfiles.find((p) => p.id === patientId);
    if (!profile) {
      return HttpResponse.json(
        { status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Không tìm thấy bệnh nhân.' },
        { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (body.fullName !== undefined && !body.fullName.trim()) {
      return HttpResponse.json(
        { status: 422, code: 'VALIDATION_ERROR', detail: 'Họ tên không được để trống.' },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    Object.assign(profile, body);
    return HttpResponse.json({ data: profile, requestId: 'mock-req-patient-patch' });
  }),

  http.get(`${base}/api/v1/patients/:patientId/contacts`, ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const items = mockPatientContacts.filter((c) => c.patientId === patientId);
    return HttpResponse.json({ items, page: 1, pageSize: 20, total: items.length });
  }),

  http.post(`${base}/api/v1/patients/:patientId/contacts`, async ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const body = (await request.json()) as UpsertPatientContactRequest;
    const dup = mockPatientContacts.find(
      (c) => c.patientId === patientId && c.type === body.type && c.value === body.value,
    );
    if (dup) {
      return HttpResponse.json(
        { status: 409, code: 'DUPLICATE_CONTACT', detail: 'Thông tin liên hệ đã tồn tại.' },
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    if (body.isPrimary) {
      for (const c of mockPatientContacts) {
        if (c.patientId === patientId && c.type === body.type) c.isPrimary = false;
      }
    }
    const created = {
      id: `c-${Date.now()}`,
      patientId,
      type: body.type,
      value: body.value,
      label: body.label,
      isPrimary: Boolean(body.isPrimary),
    };
    mockPatientContacts.push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-contact-create' }, { status: 201 });
  }),

  http.patch(
    `${base}/api/v1/patients/:patientId/contacts/:contactId`,
    async ({ request, params }) => {
      const patientId = String(params.patientId);
      const contactId = String(params.contactId);
      const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
      if (guard.error) return guard.error;

      const body = (await request.json()) as Partial<UpsertPatientContactRequest>;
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
      Object.assign(target, body);
      return HttpResponse.json({ data: target, requestId: 'mock-req-contact-patch' });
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
    return HttpResponse.json({ items, page: 1, pageSize: 20, total: items.length });
  }),

  http.post(`${base}/api/v1/patients/:patientId/addresses`, async ({ request, params }) => {
    const patientId = String(params.patientId);
    const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
    if (guard.error) return guard.error;

    const body = (await request.json()) as UpsertPatientAddressRequest;
    if (body.isPrimary) {
      for (const a of mockPatientAddresses) {
        if (a.patientId === patientId) a.isPrimary = false;
      }
    }
    const created = {
      id: `d-${Date.now()}`,
      patientId,
      line1: body.line1,
      ward: body.ward,
      district: body.district,
      city: body.city,
      isPrimary: Boolean(body.isPrimary),
    };
    mockPatientAddresses.push(created);
    return HttpResponse.json({ data: created, requestId: 'mock-req-address-create' }, { status: 201 });
  }),

  http.patch(
    `${base}/api/v1/patients/:patientId/addresses/:addressId`,
    async ({ request, params }) => {
      const patientId = String(params.patientId);
      const addressId = String(params.addressId);
      const guard = requireSelfOrStaffPatient(request.headers.get('authorization'), patientId);
      if (guard.error) return guard.error;

      const body = (await request.json()) as Partial<UpsertPatientAddressRequest>;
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
      Object.assign(target, body);
      return HttpResponse.json({ data: target, requestId: 'mock-req-address-patch' });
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
    return HttpResponse.json({ items, page: 1, pageSize: 20, total: items.length });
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
        { data: created, requestId: 'mock-req-emergency-create' },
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
    const page = Number(url.searchParams.get('page') ?? '1');
    const pageSize = Number(url.searchParams.get('pageSize') ?? '20');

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
    const start = (Math.max(1, page) - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    return HttpResponse.json({
      items,
      page,
      pageSize,
      total: filtered.length,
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
    return HttpResponse.json({ data: apt, requestId: 'mock-req-apt-get' });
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
    return HttpResponse.json({ items, page: 1, pageSize: 50, total: items.length });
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
      apt.scheduledDate = body.scheduledDate;
      apt.startTime = body.startTime;
      apt.endTime = body.endTime;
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
      return HttpResponse.json({ data: apt, requestId: 'mock-req-apt-reschedule' });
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
    return HttpResponse.json({ data: apt, requestId: 'mock-req-apt-cancel' });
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
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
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
    return HttpResponse.json({ data: ticket, requestId: 'mock-req-queue-get' });
  }),

  http.get(`${base}/api/v1/notifications`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const url = new URL(request.url);
    const isReadParam = url.searchParams.get('isRead');
    const items = mockNotifications.filter(
      (n) =>
        n.recipientUserId === user.id &&
        (isReadParam === null || String(n.isRead) === isReadParam),
    );
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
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
    const notif = mockNotifications.find((n) => n.id === String(params.notificationId));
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
    return HttpResponse.json({ data: notif, requestId: 'mock-req-notif-get' });
  }),

  http.post(`${base}/api/v1/notifications/:notificationId/read`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const notif = mockNotifications.find((n) => n.id === String(params.notificationId));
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
    notif.isRead = true;
    return HttpResponse.json({ data: notif, requestId: 'mock-req-notif-read' });
  }),

  http.post(`${base}/api/v1/notifications/read-all`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    for (const n of mockNotifications) {
      if (n.recipientUserId === user.id) n.isRead = true;
    }
    return new HttpResponse(null, { status: 204 });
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

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/diagnoses`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockEncounterDiagnoses.filter((d) => d.encounterId === enc.id));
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
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockTestOrders.filter((o) => o.encounterId === enc.id));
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
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockTestOrderItems.filter((i) => i.testOrderId === order?.testOrderId));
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
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockTestResults.filter((r) => r.testOrderItemId === item?.testOrderItemId));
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
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockPrescriptions.filter((p) => p.encounterId === enc.id));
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
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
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

  http.get(`${base}/api/v1/clinical/encounters/:encounterId/follow-ups`, ({ request, params }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const enc = mockPublishedEncounters.find((e) => e.id === params.encounterId);
    if (!enc || enc.patientId !== user.patientId || enc.status !== 'PUBLISHED') {
      return HttpResponse.json(
        { status: 403, code: 'ENCOUNTER_NOT_PUBLISHED', detail: 'Hồ sơ khám chưa được công bố.' },
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    return HttpResponse.json(mockFollowUpRecommendations.filter((f) => f.encounterId === enc.id));
  }),

  http.get(`${base}/api/v1/slots/availability`, ({ request }) => {
    const url = new URL(request.url);
    const doctorId = url.searchParams.get('doctorId') ?? '40000000-0000-4000-8000-000000000001';
    const branchId = url.searchParams.get('branchId');
    const specialtyId = url.searchParams.get('specialtyId');
    const fromDate = url.searchParams.get('fromDate') ?? new Date().toISOString().slice(0, 10);
    const toDate = url.searchParams.get('toDate') ?? fromDate;
    const doctor = mockDoctors.find((item) => item.id === doctorId);
    const data = doctor && (!specialtyId || doctor.specialtyIds.includes(specialtyId))
      ? listDatesInclusive(fromDate, toDate).flatMap((date) => {
          const slots = buildMockSlots(doctorId, date).filter(
            (slot) => slot.remaining > 0 && (!branchId || slot.branchId === branchId),
          );
          if (!slots[0]) return [];
          return [{
            date, branchId: slots[0].branchId, doctorId, specialtyId,
            slots: slots.map((slot) => ({
              slotId: slot.slotId,
              startsAt: new Date(`${date}T${slot.startTime}:00+07:00`).toISOString(),
              endsAt: new Date(`${date}T${slot.endTime}:00+07:00`).toISOString(),
              remainingCapacity: slot.remaining,
            })),
          }];
        })
      : [];
    return HttpResponse.json(mockApiPage(data, Number(url.searchParams.get('page') ?? 0),
      Number(url.searchParams.get('size') ?? 20)));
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
          { data: mockIdempotencyCache.get(`conv:${idemKey}`), requestId: 'mock-req-conv-idem' },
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
        { data: appointment, requestId: 'mock-req-reservation-convert' },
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
        { data: mockIdempotencyCache.get(`apt:${idemKey}`), requestId: 'mock-req-apt-idem' },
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
    return HttpResponse.json({ data: appointment, requestId: 'mock-req-apt-create' }, { status: 201 });
  }),
];
