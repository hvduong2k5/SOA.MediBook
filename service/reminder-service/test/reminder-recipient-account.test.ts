import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import type { DomainEvent } from '../src/reminder-events/domain-event';
import { ReminderEventHandler } from '../src/reminder-events/reminder-event.handler';

const patientId = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';
const doctorId = 'a11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const userId = 'c91d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const originalFetch = globalThis.fetch;

function config(): ConfigService {
  const values: Record<string, string> = {
    REMINDER_CONSUMER_API_URL: 'http://consumer:8082',
    REMINDER_CONSUMER_API_TOKEN: 'consumer-service-token',
    REMINDER_PROVIDER_API_URL: 'http://provider:8083',
    REMINDER_PROVIDER_API_TOKEN: 'provider-service-token',
  };
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function handler(): { instance: ReminderEventHandler; insertedRecipients: string[] } {
  const insertedRecipients: string[] = [];
  const manager = {
    async query(sql: string, values: unknown[] = []) {
      if (sql.includes('INSERT INTO processed_events')) return [{ event_id: 'event-1' }];
      if (sql.includes('INSERT INTO reminder_event_aggregate_versions')) return [{ aggregate_id: patientId }];
      if (sql.startsWith('SELECT channel_id')) return [{ channel_id: 'channel-1' }];
      if (sql.includes('COALESCE((SELECT is_enabled')) return [{ enabled: true, opted_out: false }];
      if (sql.includes('SELECT subject_template')) return [{ subject_template: null, body_template: 'notice' }];
      if (sql.includes('INSERT INTO notifications')) {
        insertedRecipients.push(String(values[0]));
        return [{ notification_id: 'notification-1', recipient_user_id: values[0], notification_type: values[1], created_at: new Date('2026-12-05T00:00:00Z') }];
      }
      if (sql.includes('INSERT INTO notification_delivery_logs') || sql.includes('UPDATE processed_events')) return [];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const dataSource = {
    transaction: (work: (manager: EntityManager) => Promise<unknown>) => work(manager as unknown as EntityManager),
  } as unknown as DataSource;
  return { instance: new ReminderEventHandler(dataSource, config()), insertedRecipients };
}

function event(eventType: string, data: Record<string, unknown>): DomainEvent {
  return {
    eventId: 'd11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1',
    eventType,
    eventVersion: 1,
    occurredAt: '2026-12-05T00:00:00Z',
    producer: 'SCHEDULING_QUEUE_SERVICE',
    correlationId: 'correlation-123',
    aggregateId: 'b11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1',
    aggregateVersion: 1,
    data,
  };
}

test('patient queue notifications and inbox use the IAM account ID, not patientId', async () => {
  globalThis.fetch = (async () => Response.json({ data: { patientId, userId } })) as typeof fetch;
  try {
    const h = handler();
    const result = await h.instance.handle(event('queue.ticket.called.v1', {
      queueTicketId: 'e11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', patientId, doctorId,
      branchId: 'b11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', ticketNumber: 'A-001',
      calledAt: '2026-12-05T00:00:00Z', callSequence: 1,
    }));
    assert.deepEqual(h.insertedRecipients, [userId]);
    assert.equal(result.notifications[0]?.userId, userId);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('doctor check-in notifications use the linked doctor IAM account ID', async () => {
  globalThis.fetch = (async () => Response.json({ data: { doctorId, userId } })) as typeof fetch;
  try {
    const h = handler();
    await h.instance.handle(event('queue.patient.checked-in.v1', {
      queueTicketId: 'e11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', patientId, doctorId,
      branchId: 'b11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', checkedInAt: '2026-12-05T00:00:00Z',
      source: 'APPOINTMENT', ticketNumber: 'A-001',
    }));
    assert.deepEqual(h.insertedRecipients, [userId]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
