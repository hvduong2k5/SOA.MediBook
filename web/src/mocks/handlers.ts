import { http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import type { LoginRequest, RefreshRequest, RegisterRequest } from '@/api/types';
import {
  makeMockTokensForEmail,
  mockCurrentUser,
  mockUsersByEmail,
} from '@/mocks/fixtures/auth';
import {
  mockBranches,
  mockDoctors,
  mockHospitals,
  mockMedicalServices,
  mockProviderAvailability,
  mockSpecialties,
} from '@/mocks/fixtures/catalog';
import {
  mockAppointments,
  mockNotifications,
  mockPatientProfiles,
  mockPublishedEncounters,
  mockQueueTickets,
} from '@/mocks/fixtures/patientDashboard';

const base = env.VITE_API_BASE_URL;

function resolveUserFromToken(authHeader: string | null) {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length);
  if (token.startsWith('mock-access:')) {
    const email = token.slice('mock-access:'.length);
    return mockUsersByEmail[email] ?? mockCurrentUser;
  }
  return mockCurrentUser;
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

  http.get(`${base}/api/v1/provider/hospitals`, () => {
    const items = mockHospitals.filter((h) => h.status === 'ACTIVE');
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
  }),

  http.get(`${base}/api/v1/provider/branches`, ({ request }) => {
    const url = new URL(request.url);
    const hospitalId = url.searchParams.get('hospitalId');
    const items = mockBranches.filter(
      (b) => b.status === 'ACTIVE' && (!hospitalId || b.hospitalId === hospitalId),
    );
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
  }),

  http.get(`${base}/api/v1/provider/specialties`, ({ request }) => {
    const url = new URL(request.url);
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockSpecialties.filter(
      (s) =>
        s.status === 'ACTIVE' &&
        (!keyword ||
          s.name.toLowerCase().includes(keyword) ||
          (s.description ?? '').toLowerCase().includes(keyword)),
    );
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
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
    return HttpResponse.json({ data: item, requestId: 'mock-req-specialty' });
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
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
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
    return HttpResponse.json({ data: item, requestId: 'mock-req-doctor' });
  }),

  http.get(`${base}/api/v1/provider/medical-services`, ({ request }) => {
    const url = new URL(request.url);
    const specialtyId = url.searchParams.get('specialtyId');
    const keyword = (url.searchParams.get('keyword') ?? '').trim().toLowerCase();
    const items = mockMedicalServices.filter(
      (m) =>
        m.status === 'ACTIVE' &&
        (!specialtyId || m.specialtyId === specialtyId) &&
        (!keyword || m.name.toLowerCase().includes(keyword)),
    );
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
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

  http.get(`${base}/api/v1/appointments`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const items = user.roles.includes('PATIENT')
      ? mockAppointments.filter((a) => a.patientId === user.patientId)
      : mockAppointments;
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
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

  http.get(`${base}/api/v1/notifications`, ({ request }) => {
    const user = resolveUserFromToken(request.headers.get('authorization'));
    if (!user) {
      return HttpResponse.json(
        { status: 401, code: 'UNAUTHORIZED', detail: 'Chưa xác thực.' },
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
    const items = mockNotifications.filter((n) => n.recipientUserId === user.id);
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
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
    const items = mockPublishedEncounters.filter((e) => e.patientId === user.patientId);
    return HttpResponse.json({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
    });
  }),
];
