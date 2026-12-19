/** provider.doctor.schedule.changed.v1 as published by Provider Service (event-api.yaml, provider schedules.service). */
export const SCHEDULE_CHANGED = 'provider.doctor.schedule.changed.v1';

export const CHANGE_TYPES = ['PUBLISHED', 'UPDATED', 'CANCELLED', 'LEAVE_APPROVED'] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

export interface ScheduleChangedEvent {
  eventId: string;
  eventType: string;
  correlationId: string | null;
  aggregateVersion: number | null;
  data: {
    scheduleId: string;
    doctorId: string;
    branchId: string;
    specialtyId: string | null;
    roomId: string | null;
    shiftId: string | null;
    startsAt: string;
    endsAt: string;
    changeType: ChangeType;
    scheduleVersion: number;
    replacesScheduleId?: string | null;
    leaveId?: string | null;
  };
}

export type ParseResult = { ok: true; event: ScheduleChangedEvent } | { ok: false; reason: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

class Poison extends Error {}

function optionalUuid(d: Record<string, unknown>, key: string): string | null {
  const v = d[key];
  if (v === undefined || v === null) return null;
  if (!isUuid(v)) throw new Poison(`data.${key} must be a UUID or null`);
  return v;
}

function requiredUuid(d: Record<string, unknown>, key: string): string {
  if (!isUuid(d[key])) throw new Poison(`data.${key} must be a UUID`);
  return d[key] as string;
}

function dateTime(d: Record<string, unknown>, key: string): string {
  const v = d[key];
  if (typeof v !== 'string' || !ISO_DATE_TIME.test(v) || Number.isNaN(Date.parse(v))) {
    throw new Poison(`data.${key} must be an ISO date-time`);
  }
  return v;
}

/**
 * Validates a message body. A failure is permanent (poison): the consumer dead-letters it instead of retrying.
 */
export function parseScheduleEvent(content: Buffer | string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(content.toString());
  } catch {
    return { ok: false, reason: 'body is not valid JSON' };
  }
  try {
    if (!isObject(raw)) throw new Poison('envelope must be an object');
    if (!isUuid(raw.eventId)) throw new Poison('eventId must be a UUID');
    if (raw.eventType !== SCHEDULE_CHANGED) throw new Poison(`eventType must be ${SCHEDULE_CHANGED}`);
    const d = raw.data;
    if (!isObject(d)) throw new Poison('data must be an object');
    const scheduleId = requiredUuid(d, 'scheduleId');
    const doctorId = requiredUuid(d, 'doctorId');
    const branchId = requiredUuid(d, 'branchId');
    const startsAt = dateTime(d, 'startsAt');
    const endsAt = dateTime(d, 'endsAt');
    if (Date.parse(endsAt) <= Date.parse(startsAt)) throw new Poison('data.endsAt must be after data.startsAt');
    if (!CHANGE_TYPES.includes(d.changeType as ChangeType)) {
      throw new Poison(`data.changeType must be one of ${CHANGE_TYPES.join(', ')}`);
    }
    if (!Number.isInteger(d.scheduleVersion) || (d.scheduleVersion as number) < 1) {
      throw new Poison('data.scheduleVersion must be a positive integer');
    }
    return {
      ok: true,
      event: {
        eventId: raw.eventId,
        eventType: raw.eventType,
        correlationId: typeof raw.correlationId === 'string' && raw.correlationId !== '' ? raw.correlationId : null,
        aggregateVersion: Number.isInteger(raw.aggregateVersion) ? (raw.aggregateVersion as number) : null,
        data: {
          doctorId,
          scheduleId,
          branchId,
          specialtyId: optionalUuid(d, 'specialtyId'),
          startsAt,
          endsAt,
          changeType: d.changeType as ChangeType,
          scheduleVersion: d.scheduleVersion as number,
          roomId: optionalUuid(d, 'roomId'),
          shiftId: optionalUuid(d, 'shiftId'),
          replacesScheduleId: optionalUuid(d, 'replacesScheduleId'),
          leaveId: optionalUuid(d, 'leaveId'),
        },
      },
    };
  } catch (err) {
    if (err instanceof Poison) return { ok: false, reason: err.message };
    throw err;
  }
}
