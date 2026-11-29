import { http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import type { LoginRequest, RefreshRequest, RegisterRequest } from '@/api/types';
import {
  makeMockTokensForEmail,
  mockCurrentUser,
  mockUsersByEmail,
} from '@/mocks/fixtures/auth';
import { mockBranches, mockDoctors, mockHospitals, mockSpecialties } from '@/mocks/fixtures/catalog';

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
    return HttpResponse.json({
      items: mockHospitals,
      page: 1,
      pageSize: 20,
      total: mockHospitals.length,
    });
  }),

  http.get(`${base}/api/v1/provider/branches`, () => {
    return HttpResponse.json({
      items: mockBranches,
      page: 1,
      pageSize: 20,
      total: mockBranches.length,
    });
  }),

  http.get(`${base}/api/v1/provider/specialties`, () => {
    return HttpResponse.json({
      items: mockSpecialties,
      page: 1,
      pageSize: 20,
      total: mockSpecialties.length,
    });
  }),

  http.get(`${base}/api/v1/provider/doctors`, () => {
    return HttpResponse.json({
      items: mockDoctors,
      page: 1,
      pageSize: 20,
      total: mockDoctors.length,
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
];
