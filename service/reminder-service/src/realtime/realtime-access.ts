import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { Principal } from '../auth/auth.types';
import { RealtimeProjection } from './realtime-projection';

const REALTIME_PERMISSIONS = [
  'realtime.patient.subscribe',
  'realtime.doctor.subscribe',
  'realtime.queue.subscribe',
  'realtime.admin.subscribe',
];

export function canReceiveProjection(principal: Principal, projection: RealtimeProjection): boolean {
  const grants = principal.grants ?? [];
  const hasGrant = (permission: string, scope: string, resourceId?: string, resourceType?: 'branch' | 'doctor') =>
    grants.some((grant) => {
      if (grant.permission !== permission || grant.scope !== scope) return false;
      if (!resourceId) return true;
      const ids = resourceType === 'branch' ? grant.branchIds : grant.doctorIds;
      return ids?.includes(resourceId) ?? false;
    });
  const a = projection.audience;

  const hasUserNotificationSubscription = grants.some((readGrant) =>
    readGrant.permission === 'notification.read.self' && grants.some((subscribeGrant) =>
      REALTIME_PERMISSIONS.includes(subscribeGrant.permission) && subscribeGrant.scope === readGrant.scope));
  if (a.userId && principal.userId === a.userId && hasUserNotificationSubscription &&
    projection.name === 'notification.created') return true;

  if (a.patientId && (principal.patientId === a.patientId || principal.userId === a.patientId) &&
    hasGrant('realtime.patient.subscribe', 'SELF')) {
    if (projection.name === 'medical-record.published' && hasGrant('medical_record.read.self', 'SELF')) return true;
    if (projection.name === 'appointment.updated' && hasGrant('appointment.read.self', 'SELF')) return true;
    if (projection.name.startsWith('queue.') && hasGrant('queue.read.self', 'SELF')) return true;
  }

  if (a.doctorId && hasGrant('realtime.doctor.subscribe', 'ASSIGNED', a.doctorId, 'doctor') &&
    hasGrant('queue.read.assigned', 'ASSIGNED', a.doctorId, 'doctor') &&
    ['appointment.updated', 'queue.ticket.called', 'queue.board.updated', 'doctor.status.updated'].includes(projection.name)) return true;

  if (a.branchId && hasGrant('realtime.queue.subscribe', 'BRANCH', a.branchId, 'branch')) {
    if (projection.name === 'appointment.updated' && hasGrant('appointment.read.all', 'BRANCH', a.branchId, 'branch')) return true;
    if (hasGrant('queue.read.all', 'BRANCH', a.branchId, 'branch') &&
      ['queue.ticket.called', 'queue.board.updated', 'doctor.status.updated'].includes(projection.name)) return true;
  }

  if (a.global && hasGrant('realtime.admin.subscribe', 'GLOBAL') && hasGrant('queue.read.all', 'GLOBAL') &&
    ['appointment.updated', 'queue.board.updated', 'doctor.status.updated'].includes(projection.name)) return true;

  return false;
}

@Injectable()
export class RealtimeAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { user?: Principal }>();
    const principal = request.user;
    if (!principal) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Bearer token required.' });
    if (!Number.isFinite(principal.expiresAt) || principal.expiresAt <= Date.now()) {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Bearer token is expired or has no expiry.' });
    }
    if (!this.canSubscribe(principal)) {
      throw new ForbiddenException({ code: 'REALTIME_SCOPE_DENIED', message: 'No realtime permission and data scope are available.' });
    }
    if (!request.accepts('text/event-stream')) {
      throw new BadRequestException({ code: 'REALTIME_ACCEPT_REQUIRED', message: 'Accept: text/event-stream is required.' });
    }
    if (Object.keys(request.query).length) {
      throw new BadRequestException({ code: 'REALTIME_QUERY_NOT_SUPPORTED', message: 'Realtime subscriptions do not accept query parameters.' });
    }
    return true;
  }

  private canSubscribe(principal: Principal): boolean {
    const grants = principal.grants ?? [];
    const hasGrant = (permission: string, scope: string, resourceId?: string, resourceType?: 'branch' | 'doctor') =>
      grants.some((grant) => {
        if (grant.permission !== permission || grant.scope !== scope) return false;
        if (!resourceId) return true;
        const ids = resourceType === 'branch' ? grant.branchIds : grant.doctorIds;
        return ids?.includes(resourceId) ?? false;
      });
    const hasUserNotificationSubscription = grants.some((readGrant) =>
      readGrant.permission === 'notification.read.self' && grants.some((subscribeGrant) =>
        REALTIME_PERMISSIONS.includes(subscribeGrant.permission) && subscribeGrant.scope === readGrant.scope));

    return hasUserNotificationSubscription ||
      (hasGrant('realtime.patient.subscribe', 'SELF') &&
        (hasGrant('queue.read.self', 'SELF') || hasGrant('medical_record.read.self', 'SELF') || hasGrant('appointment.read.self', 'SELF'))) ||
      grants.some((grant) => grant.permission === 'realtime.doctor.subscribe' && grant.scope === 'ASSIGNED' &&
        (grant.doctorIds ?? []).some((doctorId) => hasGrant('queue.read.assigned', 'ASSIGNED', doctorId, 'doctor'))) ||
      grants.some((grant) => grant.permission === 'realtime.queue.subscribe' && grant.scope === 'BRANCH' &&
        (grant.branchIds ?? []).some((branchId) => hasGrant('queue.read.all', 'BRANCH', branchId, 'branch') ||
          hasGrant('appointment.read.all', 'BRANCH', branchId, 'branch'))) ||
      (hasGrant('realtime.admin.subscribe', 'GLOBAL') && hasGrant('queue.read.all', 'GLOBAL'));
  }
}
