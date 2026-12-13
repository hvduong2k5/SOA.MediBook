import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PoolClient } from 'pg';
import { currentCorrelationId } from '../common/request-context';
import { APP_CONFIG, AppConfig } from '../config';

/** Routing keys this service publishes (event-api.yaml; the event type equals the routing key). */
export const ROUTING = {
  appointmentCreated: 'scheduling.appointment.created.v1',
  appointmentConfirmed: 'scheduling.appointment.confirmed.v1',
  appointmentRescheduled: 'scheduling.appointment.rescheduled.v1',
  appointmentCancelled: 'scheduling.appointment.cancelled.v1',
  appointmentExpired: 'scheduling.appointment.expired.v1',
  patientCheckedIn: 'queue.patient.checked-in.v1',
  walkInRegistered: 'queue.walk-in.registered.v1',
  ticketCalled: 'queue.ticket.called.v1',
  ticketStarted: 'queue.ticket.started.v1',
  ticketCompleted: 'queue.ticket.completed.v1',
  ticketDispatched: 'queue.ticket.dispatched.v1',
  ticketReordered: 'queue.ticket.reordered.v1',
  doctorStatusChanged: 'queue.doctor.operational-status.changed.v1',
} as const;

export type AggregateType = 'APPOINTMENT' | 'QUEUE_TICKET' | 'DOCTOR_OPERATIONAL_STATUS';

export interface OutboxEvent {
  aggregateType: AggregateType;
  aggregateId: string;
  routingKey: string;
  data: Record<string, unknown>; // IDs, timestamps and codes only: no PHI/PII, no free-text reasons or notes.
}

/**
 * Transactional outbox: the event row is written with the caller's client, so it commits or rolls back with the
 * business change. OutboxPublisher delivers it later.
 */
@Injectable()
export class OutboxService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /**
   * aggregateVersion is the aggregate's last outbox version + 1. Callers hold the aggregate's row lock or advisory
   * lock for the transaction, so versions of one aggregate never collide.
   */
  async enqueue(client: PoolClient, e: OutboxEvent): Promise<void> {
    const eventId = randomUUID();
    const correlationId = currentCorrelationId() ?? eventId;
    const v = await client.query<{ version: string }>(
      `SELECT COALESCE(MAX(aggregate_version), 0) + 1 AS version FROM outbox_events WHERE aggregate_type = $1 AND aggregate_id = $2`,
      [e.aggregateType, e.aggregateId],
    );
    const aggregateVersion = Number(v.rows[0].version);
    const occurredAt = new Date().toISOString();
    const payload = {
      eventId,
      eventType: e.routingKey,
      eventVersion: 1,
      occurredAt,
      producer: this.config.events.producer,
      correlationId,
      aggregateId: e.aggregateId,
      aggregateVersion,
      // Optional values that are not known are left out rather than sent as null, as Provider does.
      data: Object.fromEntries(Object.entries(e.data).filter(([, value]) => value !== null)),
    };
    const headers = { 'x-event-id': eventId, 'x-correlation-id': correlationId, 'content-type': 'application/json' };
    await client.query(
      `INSERT INTO outbox_events (event_id, aggregate_type, aggregate_id, aggregate_version, event_type, routing_key, payload,
         headers, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $5, $6::jsonb, $7::jsonb, $8)`,
      [
        eventId,
        e.aggregateType,
        e.aggregateId,
        aggregateVersion,
        e.routingKey,
        JSON.stringify(payload),
        JSON.stringify(headers),
        occurredAt,
      ],
    );
  }
}
