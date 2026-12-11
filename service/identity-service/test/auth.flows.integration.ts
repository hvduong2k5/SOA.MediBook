import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { exportPKCS8, exportSPKI, generateKeyPair } from 'jose';
import { Client, Pool } from 'pg';
import { AuthService } from '../src/auth/auth.service';
import { AdminService } from '../src/auth/admin.service';
import { JwtKeyService } from '../src/auth/jwt-key.service';
import type { Principal } from '../src/auth/auth.types';

const databaseUrl = process.env.IDENTITY_DB_URL;

test('Identity auth flows persist sessions safely and enforce registration idempotency, refresh reuse, logout, password change, and rate limits', { skip: !databaseUrl }, async () => {
  const schema = `identity_auth_${randomUUID().replaceAll('-', '')}`;
  const setup = new Client({ connectionString: databaseUrl });
  let pool: Pool | undefined;
  const consumerCalls: string[] = [];
  const consumer = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    consumerCalls.push(Buffer.concat(chunks).toString('utf8'));
    response.writeHead(201, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ data: { patientId: randomUUID() } }));
  });

  await setup.connect();
  try {
    await setup.query(`CREATE SCHEMA "${schema}"`);
    await setup.query(`SET search_path TO "${schema}", public`);
    await setup.query(await readFile(resolve(__dirname, '../identity_access.sql'), 'utf8'));
    await setup.query(await readFile(resolve(__dirname, '../migrations/001_complete_identity_schema.sql'), 'utf8'));
    await setup.query(await readFile(resolve(__dirname, '../migrations/002_assigned_scope_ids.sql'), 'utf8'));
    await setup.query(await readFile(resolve(__dirname, '../seeds/identity_roles_permissions.sql'), 'utf8'));

    consumer.listen(0, '127.0.0.1');
    await new Promise<void>((resolveListen) => consumer.once('listening', resolveListen));
    const consumerAddress = consumer.address();
    assert.ok(consumerAddress && typeof consumerAddress !== 'string');

    const { privateKey, publicKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
    const configValues: Record<string, string> = {
      JWT_KEY_ID: 'identity-auth-test-key',
      JWT_ISSUER: 'https://identity.auth.integration.test',
      JWT_AUDIENCE: 'medibook-test',
      JWT_ACCESS_TOKEN_TTL: '15m',
      JWT_REFRESH_TOKEN_TTL: '30d',
      JWT_SIGNING_PRIVATE_KEY: await exportPKCS8(privateKey),
      JWT_SIGNING_PUBLIC_KEY: await exportSPKI(publicKey),
      IDEMPOTENCY_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      IDEMPOTENCY_ENCRYPTION_KEY_VERSION: 'test-v1',
      CONSUMER_SERVICE_URL: `http://127.0.0.1:${consumerAddress.port}`,
      IDENTITY_CONSUMER_SERVICE_TOKEN: 'local-test-service-token',
    };
    const config = { get: (key: string) => configValues[key] } as ConfigService;
    pool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema},public` });
    const jwt = new JwtKeyService(config);
    const auth = new AuthService(pool, config, jwt);
    const requestContext = (ipAddress = '192.0.2.10') => ({ ipAddress, userAgent: 'identity-integration', correlationId: randomUUID() });
    const username = `patient_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const email = `${username}@example.test`;
    const body = { username, email, password: 'A-strong-test-passphrase-1', firstName: 'Test', lastName: 'Patient' };

    const registered = await auth.registerPatient(body, 'register-key-1', requestContext());
    assert.equal(registered.data.user.status, 'ACTIVE');
    assert.equal(registered.data.user.roles.includes('PATIENT'), true);
    assert.equal(consumerCalls.length, 1);
    const claims = await jwt.verifyAccessToken(registered.data.accessToken);
    assert.equal(claims.sub, registered.data.user.userId);
    assert.equal(claims.iss, configValues.JWT_ISSUER);
    assert.deepEqual(claims.aud, configValues.JWT_AUDIENCE);
    assert.equal(typeof claims.sid, 'string');
    assert.equal(Array.isArray(claims.scopes), true);
    assert.equal(JSON.stringify(registered.data.user).includes('password'), false);

    const storedSession = await pool.query('SELECT refresh_token_hash FROM user_sessions WHERE session_id=$1', [claims.sid]);
    assert.equal(storedSession.rows[0].refresh_token_hash, createHash('sha256').update(registered.data.refreshToken).digest('hex'));
    assert.notEqual(storedSession.rows[0].refresh_token_hash, registered.data.refreshToken);

    const replay = await auth.registerPatient(body, 'register-key-1', requestContext());
    assert.equal(replay.data.accessToken, registered.data.accessToken);
    assert.equal(replay.data.refreshToken, registered.data.refreshToken);
    assert.equal(consumerCalls.length, 1, 'a replay must not create a second Consumer profile');
    await assert.rejects(auth.registerPatient({ ...body, email: `other-${email}` }, 'register-key-1', requestContext()),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 409 && (error.getResponse() as { code?: string }).code === 'IDEMPOTENCY_KEY_REUSED');

    const login = await auth.login({ usernameOrContact: email, password: body.password }, requestContext());
    assert.equal(login.data.user.userId, registered.data.user.userId);
    await assert.rejects(auth.login({ usernameOrContact: email, password: 'not-the-password' }, requestContext()),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 401 && (error.getResponse() as { code?: string }).code === 'INVALID_CREDENTIALS');

    const refreshed = await auth.refresh(login.data.refreshToken, requestContext());
    assert.notEqual(refreshed.data.refreshToken, login.data.refreshToken);
    await assert.rejects(auth.refresh(login.data.refreshToken, requestContext()),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 401);
    const revokedSession = await pool.query('SELECT status FROM user_sessions WHERE session_id=$1', [
      (await jwt.verifyAccessToken(login.data.accessToken)).sid,
    ]);
    assert.equal(revokedSession.rows[0].status, 'REVOKED');

    const currentSession = await auth.login({ usernameOrContact: username, password: body.password }, requestContext());
    const currentClaims = await jwt.verifyAccessToken(currentSession.data.accessToken);
    const principal: Principal = {
      userId: String(currentClaims.sub), sessionId: String(currentClaims.sid), roles: currentClaims.roles as string[],
      permissions: currentClaims.permissions as string[], dataScopes: currentClaims.dataScopes as string[],
      branchIds: currentClaims.branchIds as string[], grants: currentClaims.grants as Principal['grants'], expiresAt: Number(currentClaims.exp) * 1000,
    };
    const currentAccount = await auth.currentAccount(principal, requestContext());
    assert.equal(currentAccount.data.userId, registered.data.user.userId);
    await auth.logout(principal, currentSession.data.refreshToken, requestContext());
    await auth.logout(principal, currentSession.data.refreshToken, requestContext());
    const logoutSession = await pool.query('SELECT status FROM user_sessions WHERE session_id=$1', [principal.sessionId]);
    assert.equal(logoutSession.rows[0].status, 'REVOKED');

    const passwordSession = await auth.login({ usernameOrContact: username, password: body.password }, requestContext());
    const passwordClaims = await jwt.verifyAccessToken(passwordSession.data.accessToken);
    const passwordPrincipal: Principal = { ...principal, sessionId: String(passwordClaims.sid) };
    await auth.changePassword(passwordPrincipal, { currentPassword: body.password, newPassword: 'A-new-test-passphrase-2' }, requestContext());
    await assert.rejects(auth.login({ usernameOrContact: username, password: body.password }, requestContext()),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 401);
    assert.equal((await auth.login({ usernameOrContact: username, password: 'A-new-test-passphrase-2' }, requestContext())).data.user.userId,
      registered.data.user.userId);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await assert.rejects(auth.login({ usernameOrContact: 'missing-account', password: 'wrong-password' }, requestContext('192.0.2.42')),
        (error: unknown) => error instanceof HttpException && error.getStatus() === 401);
    }
    await assert.rejects(auth.login({ usernameOrContact: 'missing-account', password: 'wrong-password' }, requestContext('192.0.2.42')),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 429);

    const admin = new AdminService(pool, config);
    const adminPrincipal: Principal = {
      userId: registered.data.user.userId,
      sessionId: String(claims.sid),
      roles: ['ADMIN'],
      permissions: ['account.manage', 'role.manage', 'permission.read', 'audit.identity.read'],
      dataScopes: ['GLOBAL'],
      branchIds: [],
      grants: [
        { permission: 'account.manage', scope: 'GLOBAL' },
        { permission: 'role.manage', scope: 'GLOBAL' },
        { permission: 'permission.read', scope: 'GLOBAL' },
        { permission: 'audit.identity.read', scope: 'GLOBAL' },
      ],
      expiresAt: Date.now() + 60_000,
    };
    const adminContext = requestContext();
    const createdRole = await admin.createRole(adminPrincipal, {
      roleCode: 'TEST_' + randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
      roleName: 'Integration Test Role',
      description: 'temporary integration-test role',
    }, 'admin-role-idempotency-1', adminContext);
    const createdRoleData = createdRole.data as Record<string, unknown>;
    const replayedRole = await admin.createRole(adminPrincipal, {
      roleCode: createdRoleData.roleCode as string,
      roleName: 'Integration Test Role',
      description: 'temporary integration-test role',
    }, 'admin-role-idempotency-1', adminContext);
    const replayedRoleData = replayedRole.data as Record<string, unknown>;
    assert.equal(replayedRoleData.roleId, createdRoleData.roleId);
    await assert.rejects(admin.createRole(adminPrincipal, {
      roleCode: createdRoleData.roleCode as string,
      roleName: 'Different request body',
    }, 'admin-role-idempotency-1', adminContext),
    (error: unknown) => error instanceof HttpException && error.getStatus() === 409);

    const adminUsername = 'managed_' + randomUUID().replaceAll('-', '').slice(0, 12);
    const managedUserBody = {
      username: adminUsername,
      email: adminUsername + '@example.test',
      password: 'A-strong-managed-passphrase-1',
      status: 'ACTIVE' as const,
    };
    const managedUser = await admin.createUser(adminPrincipal, managedUserBody, 'admin-user-idempotency-1', adminContext);
    const managedUserReplay = await admin.createUser(adminPrincipal, managedUserBody, 'admin-user-idempotency-1', adminContext);
    const managedUserData = managedUser.data as Record<string, unknown>;
    const managedUserReplayData = managedUserReplay.data as Record<string, unknown>;
    const managedUserId = managedUserData.userId as string;
    assert.equal(managedUserReplayData.userId, managedUserId);
    assert.equal((await admin.listUsers({ page: 0, size: 10, sort: 'createdAt:desc', keyword: adminUsername }, adminContext)).meta.totalElements, 1);
    assert.equal(((await admin.getUser(managedUserId, adminContext)).data as Record<string, unknown>).userId, managedUserId);

    const permission = await pool.query("SELECT permission_id FROM permissions WHERE permission_code='account.self.read'");
    assert.ok(permission.rows[0]?.permission_id);
    const roleId = createdRoleData.roleId as string;
    const roleCode = createdRoleData.roleCode as string;
    await admin.replaceRolePermissions(adminPrincipal, roleId,
      { permissionIds: [permission.rows[0].permission_id] }, adminContext);
    assert.equal(((await admin.getRole(roleId, adminContext)).data as Record<string, unknown>).roleId, roleId);
    assert.equal((await admin.listRoles({ page: 0, size: 10, sort: 'createdAt:desc', keyword: roleCode }, adminContext)).meta.totalElements, 1);
    await admin.updateRole(adminPrincipal, roleId, { roleName: 'Updated Integration Role' }, adminContext);

    const managedLogin = await auth.login({ usernameOrContact: adminUsername, password: managedUserBody.password }, requestContext());
    const sessionsBefore = await admin.listUserSessions(managedUserId, { page: 0, size: 10, sort: 'createdAt:desc' }, adminContext);
    assert.equal(sessionsBefore.meta.totalElements, 1);
    const sessionRows = sessionsBefore.data as Array<Record<string, unknown>>;
    const managedSessionId = sessionRows[0].sessionId as string;
    await admin.replaceUserRoles(adminPrincipal, managedUserId, { roleIds: [roleId] }, adminContext);
    assert.equal((await pool.query('SELECT status FROM user_sessions WHERE session_id=$1', [managedSessionId])).rows[0].status, 'REVOKED');

    const branchIdForScope = randomUUID();
    await assert.rejects(admin.replaceUserScopes(adminPrincipal, managedUserId, {
      assignments: [{ roleId, scopeType: 'ASSIGNED' }],
    }, adminContext), (error: unknown) => error instanceof HttpException && error.getStatus() === 422);
    await admin.replaceUserScopes(adminPrincipal, managedUserId, {
      assignments: [{ roleId, scopeType: 'ASSIGNED', scopeId: branchIdForScope }],
    }, adminContext);
    const dataScopes = (await admin.listDataScopes(adminContext)).data as Array<{ scopeType: string; requiresScopeId: boolean }>;
    assert.equal(dataScopes.find((scope) => scope.scopeType === 'ASSIGNED')?.requiresScopeId, true);
    const scopedLogin = await auth.login({ usernameOrContact: adminUsername, password: managedUserBody.password }, requestContext());
    const scopedClaims = await jwt.verifyAccessToken(scopedLogin.data.accessToken);
    assert.deepEqual(scopedClaims.doctorIds, [branchIdForScope]);
    assert.ok(managedLogin.data.refreshToken);

    await assert.rejects(admin.setUserStatus(adminPrincipal, managedUserId, { status: 'LOCKED' }, adminContext),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 422);
    await admin.setUserStatus(adminPrincipal, managedUserId, { status: 'LOCKED', reason: 'integration test lock' }, adminContext);
    await admin.revokeSession(adminPrincipal, managedSessionId, adminContext);
    assert.equal((await admin.listIdentityAuditLogs({ page: 0, size: 50, sort: 'createdAt:desc', targetUserId: managedUserId }, adminContext)).meta.totalElements >= 4, true);

    const systemAdminRole = await pool.query("SELECT role_id FROM roles WHERE role_code='ADMIN'");
    await assert.rejects(admin.updateRole(adminPrincipal, systemAdminRole.rows[0].role_id, { roleCode: 'ADMIN_RENAMED' }, adminContext),
      (error: unknown) => error instanceof HttpException && error.getStatus() === 409);
  } finally {
    await pool?.end().catch(() => undefined);
    if (consumer.listening) await new Promise<void>((resolveClose) => consumer.close(() => resolveClose()));
    await setup.query('SET search_path TO public').catch(() => undefined);
    await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await setup.end();
  }
});
