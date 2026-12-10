import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Principal } from './auth.types';
import { CurrentPrincipal } from './principal.decorator';
import { RequirePermission, RequirePermissions } from './require-permission.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';
import {
  AdminCreateRoleDto, AdminCreateUserDto, AdminListQueryDto, AdminSetUserStatusDto, AdminUpdateRoleDto, AdminUpdateUserDto,
  IdentityAuditQueryDto, ReplaceRolePermissionsDto, ReplaceUserRolesDto, ReplaceUserScopesDto,
} from './admin.dto';
import { AdminService } from './admin.service';

@Controller('admin/users')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('account.manage')
export class AdminUsersController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get()
  list(@Query() query: AdminListQueryDto, @Req() request: Request) { return this.admin.listUsers(query, context(request)); }

  @Post()
  @HttpCode(201)
  create(@CurrentPrincipal() principal: Principal, @Body() body: AdminCreateUserDto, @Headers('idempotency-key') key: string | undefined, @Req() request: Request) {
    return this.admin.createUser(principal, body, key, context(request));
  }

  @Get(':userId')
  get(@Param('userId', ParseUUIDPipe) userId: string, @Req() request: Request) { return this.admin.getUser(userId, context(request)); }

  @Patch(':userId')
  update(@CurrentPrincipal() principal: Principal, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: AdminUpdateUserDto, @Req() request: Request) {
    return this.admin.updateUser(principal, userId, body, context(request));
  }

  @Patch(':userId/status')
  setStatus(@CurrentPrincipal() principal: Principal, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: AdminSetUserStatusDto, @Req() request: Request) {
    return this.admin.setUserStatus(principal, userId, body, context(request));
  }

  @Put(':userId/roles')
  @RequirePermissions('account.manage', 'role.manage')
  replaceRoles(@CurrentPrincipal() principal: Principal, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: ReplaceUserRolesDto, @Req() request: Request) {
    return this.admin.replaceUserRoles(principal, userId, body, context(request));
  }

  @Put(':userId/data-scopes')
  @RequirePermissions('account.manage', 'role.manage')
  replaceScopes(@CurrentPrincipal() principal: Principal, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: ReplaceUserScopesDto, @Req() request: Request) {
    return this.admin.replaceUserScopes(principal, userId, body, context(request));
  }
}

@Controller('admin/roles')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('role.manage')
export class AdminRolesController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get()
  list(@Query() query: AdminListQueryDto, @Req() request: Request) { return this.admin.listRoles(query, context(request)); }

  @Post()
  @HttpCode(201)
  create(@CurrentPrincipal() principal: Principal, @Body() body: AdminCreateRoleDto, @Headers('idempotency-key') key: string | undefined, @Req() request: Request) {
    return this.admin.createRole(principal, body, key, context(request));
  }

  @Get(':roleId')
  get(@Param('roleId', ParseUUIDPipe) roleId: string, @Req() request: Request) { return this.admin.getRole(roleId, context(request)); }

  @Patch(':roleId')
  update(@CurrentPrincipal() principal: Principal, @Param('roleId', ParseUUIDPipe) roleId: string, @Body() body: AdminUpdateRoleDto, @Req() request: Request) {
    return this.admin.updateRole(principal, roleId, body, context(request));
  }

  @Put(':roleId/permissions')
  replacePermissions(@CurrentPrincipal() principal: Principal, @Param('roleId', ParseUUIDPipe) roleId: string, @Body() body: ReplaceRolePermissionsDto, @Req() request: Request) {
    return this.admin.replaceRolePermissions(principal, roleId, body, context(request));
  }
}

@Controller('admin/permissions')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('permission.read')
export class AdminPermissionsController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}
  @Get() list(@Query() query: AdminListQueryDto, @Req() request: Request) { return this.admin.listPermissions(query, context(request)); }
}

@Controller('admin/data-scopes')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('permission.read')
export class AdminDataScopesController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}
  @Get() list(@Req() request: Request) { return this.admin.listDataScopes(context(request)); }
}

@Controller('admin/users/:userId/sessions')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('account.manage')
export class AdminUserSessionsController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}
  @Get() list(@Param('userId', ParseUUIDPipe) userId: string, @Query() query: AdminListQueryDto, @Req() request: Request) {
    return this.admin.listUserSessions(userId, query, context(request));
  }
}

@Controller('admin/sessions')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('account.manage')
export class AdminSessionsController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}
  @Delete(':sessionId')
  @HttpCode(204)
  revoke(@CurrentPrincipal() principal: Principal, @Param('sessionId', ParseUUIDPipe) sessionId: string, @Req() request: Request) {
    return this.admin.revokeSession(principal, sessionId, context(request));
  }
}

@Controller('admin/identity-audit-logs')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('audit.identity.read')
export class AdminIdentityAuditController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}
  @Get() list(@Query() query: IdentityAuditQueryDto, @Req() request: Request) { return this.admin.listIdentityAuditLogs(query, context(request)); }
}

function context(request: Request) {
  const correlationId = request.header('x-correlation-id') ?? request.header('x-request-id') ?? 'unavailable';
  return { correlationId: correlationId.length <= 128 && !/[\r\n]/.test(correlationId) ? correlationId : 'unavailable', ipAddress: request.ip || undefined };
}
