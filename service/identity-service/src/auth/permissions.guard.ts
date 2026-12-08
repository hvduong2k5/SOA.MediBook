import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Principal } from './auth.types';
import { REQUIRED_PERMISSION } from './auth.types';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride<string>(REQUIRED_PERMISSION, [context.getHandler(), context.getClass()]);
    const principal = context.switchToHttp().getRequest<{ user?: Principal }>().user;
    if (!principal || !permission || !principal.permissions.includes(permission)) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'The required permission is missing.' });
    }
    return true;
  }
}
