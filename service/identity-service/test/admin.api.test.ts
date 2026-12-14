import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ConflictException, Module, NotFoundException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IDENTITY_DB, type Principal } from '../src/auth/auth.types';
import { AdminIdentityAuditController, AdminPermissionsController, AdminRolesController, AdminSessionsController, AdminUserSessionsController, AdminUsersController, AdminDataScopesController } from '../src/auth/admin.controller';
import { AdminService } from '../src/auth/admin.service';
import { JwtKeyService } from '../src/auth/jwt-key.service';
import { PermissionsGuard } from '../src/auth/permissions.guard';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';
import { validationExceptionFactory } from '../src/common/validation';

const actorId = '00000000-0000-4000-8000-000000000001';
const missingUserId = '00000000-0000-4000-8000-000000000099';
const roles: Record<string, Principal> = {
  underscoped: principal([{ permission: 'account.manage', scope: 'SELF' }]),
  accountOnly: principal([{ permission: 'account.manage', scope: 'GLOBAL' }]),
  roleOnly: principal([{ permission: 'role.manage', scope: 'GLOBAL' }]),
  admin: principal([
    { permission: 'account.manage', scope: 'GLOBAL' },
    { permission: 'role.manage', scope: 'GLOBAL' },
    { permission: 'permission.read', scope: 'GLOBAL' },
    { permission: 'audit.identity.read', scope: 'GLOBAL' },
  ]),
};

function principal(grants: Principal['grants']): Principal {
  return { userId: actorId, sessionId: actorId, roles: ['ADMIN'], grants,
    permissions: grants.map((grant) => grant.permission), dataScopes: grants.map((grant) => grant.scope),
    branchIds: [], expiresAt: Date.now() + 60_000 };
}

const fakeJwtKeyService = {
  async verifyAccessToken(token: string) {
    const selected = roles[token];
    if (!selected) throw new Error('invalid test token');
    return {
      sub: selected.userId, sid: selected.sessionId, exp: Math.floor(selected.expiresAt / 1000),
      roles: selected.roles, grants: selected.grants,
    };
  },
};

const fakeAdmin = {
  listUsers: async (_query: unknown, context: { correlationId: string }) =>
    ({ data: [], meta: { page: 0, size: 20, totalElements: 0, totalPages: 0 }, requestId: context.correlationId }),
  getUser: async (userId: string) => {
    if (userId === missingUserId) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
    return { data: { userId }, requestId: 'test' };
  },
  replaceUserRoles: async () => ({ data: { updated: true }, requestId: 'test' }),
  createRole: async (_principal: Principal, body: { roleCode: string }) => {
    if (body.roleCode === 'DUPLICATE') throw new ConflictException({ code: 'RESOURCE_ALREADY_EXISTS', message: 'Role already exists.' });
    return { data: { roleCode: body.roleCode }, requestId: 'test' };
  },
};

@Module({
  controllers: [AdminUsersController, AdminRolesController, AdminPermissionsController, AdminDataScopesController,
    AdminUserSessionsController, AdminSessionsController, AdminIdentityAuditController],
  providers: [
    PermissionsGuard,
    { provide: JwtKeyService, useValue: fakeJwtKeyService },
    { provide: IDENTITY_DB, useValue: { query: async () => ({ rowCount: 1 }) } },
    { provide: AdminService, useValue: fakeAdmin },
  ],
})
class AdminApiTestModule {}

let app: Awaited<ReturnType<typeof NestFactory.create>>;
let baseUrl: string;

before(async () => {
  try {
    app = await NestFactory.create(AdminApiTestModule, { logger: false, abortOnError: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, exceptionFactory: validationExceptionFactory }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  } catch (error) {
    process.stderr.write(`Could not start admin API test app: ${String(error)}\n`);
    throw error;
  }
});

after(async () => { await app?.close(); });

test('admin routes require authentication and GLOBAL permission grants', async () => {
  const anonymous = await fetch(`${baseUrl}/api/v1/admin/users`);
  assert.equal(anonymous.status, 401);

  const underscoped = await fetch(`${baseUrl}/api/v1/admin/users`, { headers: { authorization: 'Bearer underscoped' } });
  assert.equal(underscoped.status, 403);
  assert.equal((await underscoped.json() as { code: string }).code, 'DATA_SCOPE_DENIED');
});

test('role assignment requires both account.manage and role.manage at GLOBAL scope', async () => {
  for (const token of ['accountOnly', 'roleOnly']) {
    const denied = await fetch(`${baseUrl}/api/v1/admin/users/${missingUserId}/roles`, {
      method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ roleIds: [] }),
    });
    assert.equal(denied.status, 403, token);
  }

  const allowed = await fetch(`${baseUrl}/api/v1/admin/users/${missingUserId}/roles`, {
    method: 'PUT', headers: { authorization: 'Bearer admin', 'content-type': 'application/json' },
    body: JSON.stringify({ roleIds: [] }),
  });
  assert.equal(allowed.status, 200);
});

test('admin API preserves UUID, validation, missing-resource, and conflict responses', async () => {
  const auth = { authorization: 'Bearer admin' };
  const invalidId = await fetch(`${baseUrl}/api/v1/admin/users/not-a-uuid`, { headers: auth });
  assert.equal(invalidId.status, 400);

  const missing = await fetch(`${baseUrl}/api/v1/admin/users/${missingUserId}`, { headers: auth });
  assert.equal(missing.status, 404);

  const invalidBody = await fetch(`${baseUrl}/api/v1/admin/roles`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'idempotency-key': 'test-invalid-role' },
    body: JSON.stringify({ roleCode: 'bad code', roleName: 'Invalid' }),
  });
  assert.equal(invalidBody.status, 422);
  const invalidBodyProblem = await invalidBody.json();
  assert.equal(invalidBodyProblem.code, 'VALIDATION_ERROR');
  assert.ok(Array.isArray(invalidBodyProblem.errors) && invalidBodyProblem.errors.length > 0);

  const conflict = await fetch(`${baseUrl}/api/v1/admin/roles`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'idempotency-key': 'test-conflict-role' },
    body: JSON.stringify({ roleCode: 'DUPLICATE', roleName: 'Duplicate' }),
  });
  assert.equal(conflict.status, 409);
});
