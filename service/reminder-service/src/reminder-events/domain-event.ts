export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const REMINDER_EVENT_QUEUES: Record<string, string[]> = {
  'consumer.patient.profile.created.v1': ['q.notification.patient-profile-created'],
  'provider.doctor.account-linked.v1': ['q.reminder.doctor-account-linked'],
  'scheduling.appointment.created.v1': ['q.reminder.appointment-created', 'q.notification.appointment-created'],
  'scheduling.appointment.confirmed.v1': ['q.notification.appointment-confirmed'],
  'scheduling.appointment.rescheduled.v1': ['q.reminder.appointment-rescheduled', 'q.notification.appointment-rescheduled'],
  'scheduling.appointment.cancelled.v1': ['q.reminder.appointment-cancelled', 'q.notification.appointment-cancelled'],
  'scheduling.appointment.expired.v1': ['q.reminder.appointment-expired', 'q.notification.appointment-expired'],
  'queue.patient.checked-in.v1': ['q.notification.patient-checked-in'],
  'queue.walk-in.registered.v1': ['q.notification.walk-in-registered'],
  'queue.ticket.called.v1': ['q.notification.queue-ticket-called'],
  'queue.ticket.started.v1': ['q.notification.queue-ticket-started'],
  'queue.ticket.completed.v1': ['q.notification.queue-ticket-completed'],
  'queue.ticket.dispatched.v1': ['q.notification.queue-ticket-dispatched'],
  'queue.ticket.reordered.v1': ['q.notification.queue-ticket-reordered'],
  'queue.doctor.operational-status.changed.v1': ['q.notification.doctor-operational-status-changed'],
  'clinical.encounter.published.v1': ['q.notification.encounter-published'],
  'clinical.follow-up.recommended.v1': ['q.reminder.follow-up-recommended', 'q.notification.follow-up-recommended'],
};

export interface DomainEvent {
  eventId: string;
  eventType: string;
  eventVersion: number;
  occurredAt: string;
  producer: string;
  correlationId: string;
  aggregateId: string;
  aggregateVersion: number;
  data: Record<string, unknown>;
}

const REQUIRED_DATA: Record<string, string[]> = {
  'consumer.patient.profile.created.v1': ['patientId', 'userId', 'profileCreatedAt', 'profileStatus'],
  'provider.doctor.account-linked.v1': ['doctorId', 'linkedAt'],
  'scheduling.appointment.created.v1': ['appointmentId', 'patientId', 'doctorId', 'branchId', 'startsAt', 'endsAt', 'timezone', 'bookingSource', 'appointmentStatus'],
  'scheduling.appointment.confirmed.v1': ['appointmentId', 'patientId', 'doctorId', 'confirmedAt'],
  'scheduling.appointment.rescheduled.v1': ['appointmentId', 'patientId', 'doctorId', 'oldStartsAt', 'oldEndsAt', 'newStartsAt', 'newEndsAt', 'branchId', 'changedByUserId'],
  'scheduling.appointment.cancelled.v1': ['appointmentId', 'patientId', 'doctorId', 'startsAt', 'cancelledAt', 'cancelledByUserId'],
  'scheduling.appointment.expired.v1': ['appointmentId', 'patientId', 'expiredAt', 'reasonCode'],
  'queue.patient.checked-in.v1': ['queueTicketId', 'patientId', 'doctorId', 'branchId', 'checkedInAt', 'source', 'ticketNumber'],
  'queue.walk-in.registered.v1': ['queueTicketId', 'patientId', 'doctorId', 'branchId', 'ticketNumber', 'queueDate', 'registeredAt'],
  'queue.ticket.called.v1': ['queueTicketId', 'patientId', 'doctorId', 'branchId', 'ticketNumber', 'calledAt', 'callSequence'],
  'queue.ticket.started.v1': ['queueTicketId', 'patientId', 'doctorId', 'branchId', 'startedAt'],
  'queue.ticket.completed.v1': ['queueTicketId', 'patientId', 'doctorId', 'branchId', 'completedAt', 'completionCode'],
  'queue.ticket.dispatched.v1': ['queueTicketId', 'patientId', 'branchId', 'toDoctorId', 'dispatchedAt', 'actorUserId', 'reasonCode'],
  'queue.ticket.reordered.v1': ['queueTicketId', 'patientId', 'doctorId', 'branchId', 'previousPosition', 'newPosition', 'reasonCode', 'actorUserId', 'changedAt'],
  'queue.doctor.operational-status.changed.v1': [],
  'clinical.encounter.published.v1': ['encounterId', 'patientId', 'publishedAt', 'recordVersion'],
  'clinical.follow-up.recommended.v1': ['followUpId', 'patientId', 'reminderAt'],
};

const EXPECTED_PRODUCER: Record<string, string> = {
  'consumer.patient.profile.created.v1': 'CONSUMER_SERVICE',
  'provider.doctor.account-linked.v1': 'PROVIDER_RESOURCE_SERVICE',
  'provider.doctor.schedule.changed.v1': 'PROVIDER_RESOURCE_SERVICE',
  ...Object.fromEntries(Object.keys(REMINDER_EVENT_QUEUES).filter((key) => key.startsWith('scheduling.') || key.startsWith('queue.')).map((key) => [key, 'SCHEDULING_QUEUE_SERVICE'])),
  'clinical.encounter.published.v1': 'CLINICAL_SERVICE',
  'clinical.follow-up.recommended.v1': 'CLINICAL_SERVICE',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function validateDomainEvent(routingKey: string, value: unknown, headers?: Record<string, unknown>): DomainEvent {
  if (!Object.hasOwn(REMINDER_EVENT_QUEUES, routingKey) || !isRecord(value)) {
    throw new Error('unsupported_event');
  }
  const event = value as unknown as DomainEvent;
  if (event.eventType !== routingKey || !UUID_PATTERN.test(String(event.eventId)) ||
    typeof event.correlationId !== 'string' || event.correlationId.trim().length === 0 ||
    event.correlationId.length > 128 || /[\r\n]/.test(event.correlationId) ||
    !UUID_PATTERN.test(String(event.aggregateId)) ||
    event.eventVersion !== 1 || !Number.isInteger(event.aggregateVersion) ||
    !Number.isFinite(Date.parse(event.occurredAt)) || event.producer !== EXPECTED_PRODUCER[routingKey] ||
    (event.data !== null && event.data !== undefined && !isRecord(event.data))) {
    throw new Error('invalid_event_envelope');
  }
  for (const key of REQUIRED_DATA[routingKey] ?? []) {
    if (!event.data || event.data[key] === undefined || event.data[key] === null || event.data[key] === '') {
      throw new Error('invalid_event_data');
    }
  }
  if (headers && (String(headers['x-event-id'] ?? '') !== event.eventId || String(headers['x-correlation-id'] ?? '') !== event.correlationId)) {
    throw new Error('event_headers_mismatch');
  }
  for (const [key, fieldValue] of Object.entries(event.data ?? {})) {
    if (key.endsWith('Id') && fieldValue != null && (typeof fieldValue !== 'string' || !UUID_PATTERN.test(fieldValue))) {
      throw new Error('invalid_event_identifier');
    }
  }
  return { ...event, data: (event.data ?? {}) as Record<string, unknown> };
}
