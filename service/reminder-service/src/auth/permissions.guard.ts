import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { REQUIRED_PERMISSION, type Principal } from './auth.types';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string>(REQUIRED_PERMISSION, [context.getHandler(), context.getClass()]);
    const principal = context.switchToHttp().getRequest<Request & { user?: Principal }>().user;
    const grants = principal?.grants ?? [];
    if (!principal || !required || !grants.some((grant) => grant.permission === required)) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'The required permission is missing.' });
    }
    if (['channel.manage', 'template.manage', 'reminder.monitor.read', 'notification.audit.read'].includes(required) &&
      !grants.some((grant) => grant.permission === required && grant.scope === 'GLOBAL')) {
      throw new ForbiddenException({ code: 'DATA_SCOPE_DENIED', message: 'The required administrative data scope is missing.' });
    }
    return true;
  }
}
