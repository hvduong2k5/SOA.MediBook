export interface PatientProfileCreatedEvent {
  eventId: string;
  eventType: 'consumer.patient.profile.created.v1';
  eventVersion: 1;
  occurredAt: string;
  producer: 'CONSUMER_SERVICE';
  correlationId: string;
  aggregateId: string;
  aggregateVersion: number;
  data: {
    patientId: string;
    userId: string;
    profileCreatedAt: string;
    profileStatus: string;
  };
}

export class PermanentEventError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'PermanentEventError';
  }
}

const ROUTING_KEY = 'consumer.patient.profile.created.v1';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ENVELOPE_FIELDS = new Set([
  'eventId', 'eventType', 'eventVersion', 'occurredAt', 'producer', 'correlationId',
  'aggregateId', 'aggregateVersion', 'data',
]);
const DATA_FIELDS = new Set(['patientId', 'userId', 'profileCreatedAt', 'profileStatus']);

export function parsePatientProfileCreatedEvent(raw: unknown): PatientProfileCreatedEvent {
  if (!isRecord(raw) || hasUnknownFields(raw, ENVELOPE_FIELDS) ||
    !isUuid(raw.eventId) || raw.eventType !== ROUTING_KEY || raw.eventVersion !== 1 ||
    !isDateTime(raw.occurredAt) || raw.producer !== 'CONSUMER_SERVICE' ||
    !isNonEmptyString(raw.correlationId) || !isUuid(raw.aggregateId) ||
    !Number.isSafeInteger(raw.aggregateVersion) || Number(raw.aggregateVersion) < 1 ||
    !isRecord(raw.data) || hasUnknownFields(raw.data, DATA_FIELDS) ||
    !isUuid(raw.data.patientId) || !isUuid(raw.data.userId) ||
    !isDateTime(raw.data.profileCreatedAt) || !isNonEmptyString(raw.data.profileStatus)) {
    throw new PermanentEventError('invalid_patient_profile_event');
  }

  return raw as unknown as PatientProfileCreatedEvent;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasUnknownFields(value: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(value).some((field) => !allowed.has(field));
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isDateTime(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}
