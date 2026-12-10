import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Principal } from './auth.types';
import { REQUIRED_PERMISSION } from './auth.types';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string | string[]>(REQUIRED_PERMISSION, [context.getHandler(), context.getClass()]);
    const principal = context.switchToHttp().getRequest<{ user?: Principal }>().user;
    const permissions = typeof required === 'string' ? [required] : required;
    if (!principal || !permissions?.length || permissions.some((permission) => !principal.permissions.includes(permission))) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'The required permission is missing.' });
    }
    const globalPermissions = ['account.manage', 'role.manage', 'permission.read', 'audit.identity.read'];
    if (permissions.some((permission) => globalPermissions.includes(permission) &&
      !principal.grants.some((grant) => grant.permission === permission && grant.scope === 'GLOBAL'))) {
      throw new ForbiddenException({ code: 'DATA_SCOPE_DENIED', message: 'The required administrative data scope is missing.' });
    }
    return true;
  }
}
