import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDomainEvent } from '../src/reminder-events/domain-event';

const id = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';

function event(eventType: string, data: Record<string, unknown>) {
  return {
    eventId: id,
    eventType,
    eventVersion: 1,
    occurredAt: '2026-12-02T00:00:00Z',
    producer: 'SCHEDULING_QUEUE_SERVICE',
    correlationId: 'request-2026-12-02_01',
    aggregateId: id,
    aggregateVersion: 1,
    data,
  };
}

test('accepts appointment and queue events when optional room or specialty IDs are omitted', () => {
  const appointment = event('scheduling.appointment.created.v1', {
    appointmentId: id,
    patientId: id,
    doctorId: id,
    branchId: id,
    startsAt: '2026-12-03T09:00:00Z',
    endsAt: '2026-12-03T09:30:00Z',
    timezone: 'Asia/Ho_Chi_Minh',
    bookingSource: 'ONLINE',
    appointmentStatus: 'CONFIRMED',
  });
  const walkIn = event('queue.walk-in.registered.v1', {
    queueTicketId: id,
    patientId: id,
    doctorId: id,
    branchId: id,
    ticketNumber: 'A-001',
    queueDate: '2026-12-02',
    registeredAt: '2026-12-02T00:00:00Z',
  });
  const called = event('queue.ticket.called.v1', {
    queueTicketId: id,
    patientId: id,
    doctorId: id,
    branchId: id,
    ticketNumber: 'A-001',
    calledAt: '2026-12-02T00:00:00Z',
    callSequence: 1,
  });
  const started = event('queue.ticket.started.v1', {
    queueTicketId: id,
    patientId: id,
    doctorId: id,
    branchId: id,
    startedAt: '2026-12-02T00:00:00Z',
  });

  assert.equal(validateDomainEvent('scheduling.appointment.created.v1', appointment).data.appointmentId, id);
  assert.equal(validateDomainEvent('queue.walk-in.registered.v1', walkIn).data.queueTicketId, id);
  assert.equal(validateDomainEvent('queue.ticket.called.v1', called).data.queueTicketId, id);
  assert.equal(validateDomainEvent('queue.ticket.started.v1', started).data.queueTicketId, id);
});

test('still rejects missing required appointment fields', () => {
  const invalid = event('scheduling.appointment.created.v1', { patientId: id });
  assert.throws(() => validateDomainEvent('scheduling.appointment.created.v1', invalid), /invalid_event_data/);
});
