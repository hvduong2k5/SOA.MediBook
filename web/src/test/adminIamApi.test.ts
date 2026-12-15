import { beforeEach, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { adminIamApi } from '@/api/endpoints/adminIam';

describe('adminIamApi normalization (real Identity shapes)', () => {
  beforeEach(() => {
    tokenStore.setTokens({
      accessToken: 'mock-access:admin.demo@medibook.local',
      refreshToken: 'mock-refresh:admin.demo@medibook.local',
    });
  });

  it('listUsers maps the contract Page envelope ({data, meta}) and derives scope/fullName', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/admin/users`, () =>
        HttpResponse.json({
          data: [
            {
              userId: 'u1',
              username: 'doctor01',
              email: 'doctor01@clinic.vn',
              phone: null,
              status: 'ACTIVE',
              roles: ['DOCTOR'],
              emailVerifiedAt: null,
              phoneVerifiedAt: null,
              lastLoginAt: null,
              passwordChangedAt: null,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          meta: { page: 0, size: 50, totalElements: 1, totalPages: 1 },
        }),
      ),
    );

    const res = await adminIamApi.listUsers({ page: 0, size: 50 });
    expect(res.data.total).toBe(1);
    expect(res.data.items).toHaveLength(1);
    expect(res.data.items[0]).toMatchObject({
      userId: 'u1',
      username: 'doctor01',
      fullName: 'doctor01',
      dataScope: 'ASSIGNED',
      roles: ['DOCTOR'],
      status: 'ACTIVE',
    });
  });

  it('listIdentityAuditLogs maps actionCode/outcome raw rows', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/admin/identity-audit-logs`, () =>
        HttpResponse.json({
          data: [
            {
              auditId: 7,
              actorUserId: 'admin-1',
              targetUserId: 'u1',
              actionCode: 'REVOKE_SESSION',
              outcome: 'SUCCESS',
              ipAddress: '::1',
              occurredAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          meta: { page: 0, size: 50, totalElements: 1, totalPages: 1 },
        }),
      ),
    );

    const res = await adminIamApi.listIdentityAuditLogs({ userId: 'u1', action: 'REVOKE_SESSION' });
    expect(res.data.items).toHaveLength(1);
    expect(res.data.items[0]).toMatchObject({
      id: '7',
      action: 'REVOKE_SESSION',
      actorEmail: 'admin-1',
      targetUserId: 'u1',
    });
    expect(res.data.items[0]!.detail).toContain('REVOKE_SESSION');
    expect(res.data.items[0]!.detail).toContain('SUCCESS');
  });

  it('replaceUserRoles / replaceUserDataScopes PUT the contract payloads', async () => {
    const seen: { roles?: unknown; scopes?: unknown } = {};
    server.use(
      http.put(`${env.VITE_API_BASE_URL}/api/v1/admin/users/u1/roles`, async ({ request }) => {
        seen.roles = await request.json();
        return HttpResponse.json({ data: { updated: true } });
      }),
      http.put(`${env.VITE_API_BASE_URL}/api/v1/admin/users/u1/data-scopes`, async ({ request }) => {
        seen.scopes = await request.json();
        return HttpResponse.json({ data: { updated: true } });
      }),
    );

    const roleId = '00000000-0000-4000-8000-000000000202';
    const doctorId = '40000000-0000-4000-8000-000000000001';

    await adminIamApi.replaceUserRoles('u1', [roleId]);
    expect(seen.roles).toEqual({ roleIds: [roleId] });

    await adminIamApi.replaceUserDataScopes('u1', [
      { roleId, scopeType: 'ASSIGNED', scopeId: doctorId },
    ]);
    expect(seen.scopes).toEqual({
      assignments: [{ roleId, scopeType: 'ASSIGNED', scopeId: doctorId }],
    });
  });

  it('createUser posts with Idempotency-Key and updateUser patches password', async () => {
    const seen: { createBody?: unknown; idemKey?: string | null; patchBody?: unknown } = {};
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/admin/users`, async ({ request }) => {
        seen.createBody = await request.json();
        seen.idemKey = request.headers.get('idempotency-key');
        return HttpResponse.json(
          {
            data: {
              userId: 'u9',
              username: 'newstaff',
              email: 'newstaff@clinic.vn',
              phone: null,
              status: 'ACTIVE',
              roles: ['PATIENT'],
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          },
          { status: 201 },
        );
      }),
      http.patch(`${env.VITE_API_BASE_URL}/api/v1/admin/users/u9`, async ({ request }) => {
        seen.patchBody = await request.json();
        return HttpResponse.json({
          data: {
            userId: 'u9',
            username: 'newstaff',
            email: 'newstaff@clinic.vn',
            phone: null,
            status: 'ACTIVE',
            roles: ['PATIENT'],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        });
      }),
    );

    const created = await adminIamApi.createUser({
      username: 'newstaff',
      email: 'newstaff@clinic.vn',
      password: 'MediBookDemo123!',
      status: 'ACTIVE',
      roleIds: ['00000000-0000-4000-8000-000000000204'],
    });
    expect(created.data).toMatchObject({ userId: 'u9', username: 'newstaff', roles: ['PATIENT'] });
    expect(seen.idemKey).toBeTruthy();
    expect(seen.createBody).toEqual({
      username: 'newstaff',
      email: 'newstaff@clinic.vn',
      password: 'MediBookDemo123!',
      status: 'ACTIVE',
      roleIds: ['00000000-0000-4000-8000-000000000204'],
    });

    await adminIamApi.updateUser('u9', { password: 'MediBookNew123!' });
    expect(seen.patchBody).toEqual({ password: 'MediBookNew123!' });
  });
});
