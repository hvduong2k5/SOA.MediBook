import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { Principal } from '../auth/auth.types';
import { RealtimeProjection } from './realtime-projection';

export function canReceiveProjection(principal: Principal, projection: RealtimeProjection): boolean {
  const permission = (required: string) => principal.permissions.includes(required);
  const scope = (required: string) => principal.dataScopes.includes(required);
  const a = projection.audience;

  const hasRealtimePermission = ['realtime.patient.subscribe', 'realtime.doctor.subscribe', 'realtime.queue.subscribe', 'realtime.admin.subscribe']
    .some((required) => permission(required));
  if (a.userId && principal.userId === a.userId && hasRealtimePermission &&
    ['SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL'].some((required) => scope(required)) &&
    permission('notification.read.self') && projection.name === 'notification.created') return true;

  if (a.patientId && (principal.patientId === a.patientId || principal.userId === a.patientId) &&
    permission('realtime.patient.subscribe') && scope('SELF')) {
    if (projection.name === 'medical-record.published' && permission('medical_record.read.self')) return true;
    if (projection.name === 'appointment.updated' && (permission('scheduling.read') || permission('appointment.read.self'))) return true;
    if (projection.name.startsWith('queue.') && permission('queue.read.self')) return true;
  }

  if (a.doctorId && principal.doctorId === a.doctorId && permission('realtime.doctor.subscribe') &&
    scope('ASSIGNED') && permission('queue.read.assigned') &&
    ['appointment.updated', 'queue.ticket.called', 'queue.board.updated', 'doctor.status.updated'].includes(projection.name)) return true;

  if (a.branchId && principal.branchIds.includes(a.branchId) && permission('realtime.queue.subscribe') &&
    scope('BRANCH') && (permission('queue.read.all') || permission('scheduling.read')) &&
    ['appointment.updated', 'queue.ticket.called', 'queue.board.updated', 'doctor.status.updated'].includes(projection.name)) return true;

  if (a.global && scope('GLOBAL') && permission('realtime.admin.subscribe') && permission('queue.read.all') &&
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
    const p = new Set(principal.permissions);
    const s = new Set(principal.dataScopes);
    const hasRealtimePermission = ['realtime.patient.subscribe', 'realtime.doctor.subscribe', 'realtime.queue.subscribe', 'realtime.admin.subscribe']
      .some((required) => p.has(required));
    return (hasRealtimePermission && p.has('notification.read.self') &&
      ['SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL'].some((required) => s.has(required))) ||
      (p.has('realtime.patient.subscribe') && s.has('SELF') &&
        (p.has('queue.read.self') || p.has('medical_record.read.self') || p.has('scheduling.read') || p.has('appointment.read.self'))) ||
      (p.has('realtime.doctor.subscribe') && s.has('ASSIGNED') && Boolean(principal.doctorId) && p.has('queue.read.assigned')) ||
      (p.has('realtime.queue.subscribe') && s.has('BRANCH') && principal.branchIds.length > 0 && (p.has('queue.read.all') || p.has('scheduling.read'))) ||
      (p.has('realtime.admin.subscribe') && s.has('GLOBAL') && p.has('queue.read.all'));
  }
}
