import { DomainEvent } from '../reminder-events/domain-event';

export type RealtimeAudience = {
  userId?: string;
  patientId?: string;
  doctorId?: string;
  branchId?: string;
  global?: boolean;
};

export interface RealtimeProjection {
  eventId: string;
  occurredAt: string;
  name: string;
  audience: RealtimeAudience;
  data: Record<string, string | number | boolean>;
}

export interface RealtimeNotification {
  notificationId: string;
  userId: string;
  notificationType: string;
  createdAt: string;
}

const id = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;
const scalar = (value: unknown): string | number | boolean | undefined =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : undefined;

function pick(source: Record<string, unknown>, keys: string[]): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const key of keys) {
    const value = scalar(source[key]);
    if (value !== undefined) result[key] = value;
  }
  return result;
}

export function projectDomainEvent(event: DomainEvent): RealtimeProjection[] {
  const d = event.data;
  const patientId = id(d.patientId);
  const doctorId = id(d.doctorId) ?? id(d.toDoctorId);
  const branchId = id(d.branchId);
  const base = { eventId: event.eventId, occurredAt: event.occurredAt };
  const audiences: RealtimeAudience[] = [
    ...(patientId ? [{ patientId }] : []),
    ...(doctorId ? [{ doctorId }] : []),
    ...(branchId ? [{ branchId }] : []),
    ...(branchId ? [{ branchId, global: true }] : []),
  ];

  if (event.eventType.startsWith('scheduling.appointment.')) {
    const startsAt = id(d.newStartsAt) ?? id(d.startsAt);
    const data = pick({
      appointmentId: d.appointmentId,
      status: event.eventType.endsWith('cancelled.v1') ? 'CANCELLED'
        : event.eventType.endsWith('expired.v1') ? 'EXPIRED'
          : event.eventType.endsWith('created.v1') ? d.appointmentStatus : 'CONFIRMED',
      startsAt, doctorId: d.doctorId, roomId: d.roomId,
    }, ['appointmentId', 'status', 'startsAt', 'doctorId', 'roomId']);
    return audiences.length ? [{ ...base, name: 'appointment.updated', audience: mergeAudience(audiences), data }] : [];
  }

  if (event.eventType.startsWith('queue.')) {
    const status = event.eventType.endsWith('called.v1') ? 'CALLED'
      : event.eventType.endsWith('started.v1') ? 'IN_PROGRESS'
        : event.eventType.endsWith('completed.v1') ? 'COMPLETED'
          : event.eventType.endsWith('dispatched.v1') || event.eventType.endsWith('reordered.v1') || event.eventType.includes('checked-in') || event.eventType.includes('walk-in') ? 'WAITING'
            : scalar(d.status);
    if (event.eventType === 'queue.doctor.operational-status.changed.v1') {
      if (!doctorId || !branchId) return [];
      return [{ ...base, name: 'doctor.status.updated', audience: { doctorId, branchId, global: true },
        data: pick({ doctorId, branchId, status: d.status, updatedAt: d.changedAt ?? d.occurredAt ?? event.occurredAt }, ['doctorId', 'branchId', 'status', 'updatedAt']) }];
    }
    const data = pick({
      queueTicketId: d.queueTicketId, status, ticketNumber: d.ticketNumber,
      doctorId, roomId: d.roomId, calledAt: d.calledAt, updatedAt: d.changedAt ?? d.completedAt ?? d.startedAt ?? d.checkedInAt ?? d.registeredAt ?? d.dispatchedAt,
      position: d.newPosition, estimatedWaitMinutes: d.estimatedWaitMinutes,
    }, ['queueTicketId', 'status', 'ticketNumber', 'doctorId', 'roomId', 'calledAt', 'updatedAt', 'position', 'estimatedWaitMinutes']);
    const name = event.eventType === 'queue.ticket.called.v1' ? 'queue.ticket.called' : 'queue.ticket.updated';
    const output: RealtimeProjection[] = [];
    if (patientId) output.push({ ...base, name, audience: { patientId }, data });
    const staffAudience = mergeAudience(audiences.filter((a) => a.doctorId || a.branchId || a.global));
    if (staffAudience.doctorId || staffAudience.branchId || staffAudience.global) {
      output.push({ ...base, name: 'queue.board.updated', audience: staffAudience, data });
    }
    return output;
  }

  if (event.eventType === 'clinical.encounter.published.v1' && patientId) {
    return [{ ...base, name: 'medical-record.published', audience: { patientId },
      data: pick({ encounterId: d.encounterId, publishedAt: d.publishedAt, recordVersion: d.recordVersion }, ['encounterId', 'publishedAt', 'recordVersion']) }];
  }
  return [];
}

export function projectNotification(event: DomainEvent, notification: RealtimeNotification): RealtimeProjection {
  return {
    eventId: notification.notificationId,
    occurredAt: notification.createdAt,
    name: 'notification.created',
    audience: { userId: notification.userId },
    data: pick({ notificationId: notification.notificationId, notificationType: notification.notificationType,
      sourceEventId: event.eventId }, ['notificationId', 'notificationType', 'sourceEventId']),
  };
}

function mergeAudience(audiences: RealtimeAudience[]): RealtimeAudience {
  return audiences.reduce<RealtimeAudience>((merged, audience) => ({
    userId: merged.userId ?? audience.userId,
    patientId: merged.patientId ?? audience.patientId,
    doctorId: merged.doctorId ?? audience.doctorId,
    branchId: merged.branchId ?? audience.branchId,
    global: merged.global || audience.global || undefined,
  }), {});
}
