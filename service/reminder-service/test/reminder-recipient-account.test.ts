import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import type { DomainEvent } from '../src/reminder-events/domain-event';
import { ReminderEventHandler } from '../src/reminder-events/reminder-event.handler';

const patientId = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';
const doctorId = 'a11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const userId = 'c91d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const otherUserId = 'c91d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e2';
const originalFetch = globalThis.fetch;

function config(): ConfigService {
  const values: Record<string, string> = {
    REMINDER_PROVIDER_API_URL: 'http://provider:8083',
    REMINDER_PROVIDER_API_TOKEN: 'provider-service-token',
  };
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

interface Harness {
  instance: ReminderEventHandler;
  insertedRecipients: string[];
  patientLinks: Map<string, string>;
  doctorLinks: Map<string, string>;
  linkSelects: number;
}

function handler(seed: { duplicate?: boolean } = {}): Harness {
  const insertedRecipients: string[] = [];
  const patientLinks = new Map<string, string>();
  const doctorLinks = new Map<string, string>();
  let linkSelects = 0;
  const manager = {
    async query(sql: string, values: unknown[] = []) {
      if (sql.includes('INSERT INTO processed_events')) {
        return seed.duplicate ? [] : [{ event_id: 'event-1' }];
      }
      if (sql.includes('FROM notifications')) return [];
      if (sql.includes('INSERT INTO reminder_event_aggregate_versions')) return [{ aggregate_id: patientId }];
      if (sql.includes('FROM patient_account_links')) {
        linkSelects += 1;
        const linked = patientLinks.get(String(values[0]));
        return linked ? [{ user_id: linked }] : [];
      }
      if (sql.includes('INSERT INTO patient_account_links')) {
        patientLinks.set(String(values[0]), String(values[1]));
        return [];
      }
      if (sql.includes('INSERT INTO doctor_account_links')) {
        doctorLinks.set(String(values[0]), String(values[1]));
        return [];
      }
      if (sql.includes('DELETE FROM doctor_account_links')) {
        doctorLinks.delete(String(values[0]));
        return [];
      }
      if (sql.includes('FROM doctor_account_links')) {
        linkSelects += 1;
        const linked = doctorLinks.get(String(values[0]));
        return linked ? [{ user_id: linked }] : [];
      }
      if (sql.startsWith('SELECT channel_id')) return [{ channel_id: 'channel-1' }];
      if (sql.includes('COALESCE((SELECT is_enabled')) return [{ enabled: true, opted_out: false }];
      if (sql.includes('SELECT subject_template')) return [{ subject_template: null, body_template: 'notice' }];
      if (sql.includes('INSERT INTO notifications')) {
        insertedRecipients.push(String(values[0]));
        return [{ notification_id: 'notification-1', recipient_user_id: values[0], notification_type: values[1], created_at: new Date('2026-12-05T00:00:00Z') }];
      }
      if (sql.includes('INSERT INTO notification_delivery_logs') || sql.includes('INSERT INTO reminder_jobs')) return [];
      if (sql.includes('UPDATE processed_events') || sql.includes('UPDATE reminder_jobs')) return [];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const dataSource = {
    transaction: (work: (manager: EntityManager) => Promise<unknown>) => work(manager as unknown as EntityManager),
  } as unknown as DataSource;
  return {
    instance: new ReminderEventHandler(dataSource, config()),
    insertedRecipients,
    patientLinks,
    doctorLinks,
    get linkSelects() { return linkSelects; },
  };
}

function event(eventType: string, data: Record<string, unknown>, overrides: Partial<DomainEvent> = {}): DomainEvent {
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
    ...overrides,
  };
}

function forbidFetch(): void {
  globalThis.fetch = (async () => { throw new Error('HTTP lookup must not be called'); }) as typeof fetch;
}

test('patient queue notifications resolve the IAM account from the local link projection', async () => {
  forbidFetch();
  try {
    const h = handler();
    h.patientLinks.set(patientId, userId);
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

test('doctor check-in notifications resolve from the local doctor link projection', async () => {
  forbidFetch();
  try {
    const h = handler();
    h.doctorLinks.set(doctorId, userId);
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

test('doctor resolution falls back to the Provider internal endpoint on projection miss', async () => {
  const seenUrls: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    seenUrls.push(String(input));
    return Response.json({ data: { doctorId, userId } });
  }) as typeof fetch;
  try {
    const h = handler();
    await h.instance.handle(event('queue.patient.checked-in.v1', {
      queueTicketId: 'e11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', patientId, doctorId,
      branchId: 'b11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', checkedInAt: '2026-12-05T00:00:00Z',
      source: 'APPOINTMENT', ticketNumber: 'A-001',
    }));
    assert.deepEqual(h.insertedRecipients, [userId]);
    assert.equal(seenUrls.length, 1);
    assert.match(seenUrls[0]!, /internal\/doctors/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('patient profile created event stores the account link projection', async () => {
  forbidFetch();
  try {
    const h = handler();
    await h.instance.handle(event('consumer.patient.profile.created.v1', {
      patientId, userId, profileCreatedAt: '2026-12-05T00:00:00Z', profileStatus: 'ACTIVE',
    }, { producer: 'CONSUMER_SERVICE', aggregateId: patientId }));
    assert.equal(h.patientLinks.get(patientId), userId);
    assert.deepEqual(h.insertedRecipients, [userId]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('doctor account linked event upserts the link and unlink removes it', async () => {
  forbidFetch();
  try {
    const h = handler();
    await h.instance.handle(event('provider.doctor.account-linked.v1', {
      doctorId, userId, linkedAt: '2026-12-05T00:00:00Z',
    }, { producer: 'PROVIDER_RESOURCE_SERVICE', aggregateId: doctorId }));
    assert.equal(h.doctorLinks.get(doctorId), userId);

    await h.instance.handle(event('provider.doctor.account-linked.v1', {
      doctorId, userId: null, linkedAt: '2026-12-05T00:01:00Z',
    }, {
      producer: 'PROVIDER_RESOURCE_SERVICE', aggregateId: doctorId, aggregateVersion: 2,
      eventId: 'd11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e2',
    }));
    assert.equal(h.doctorLinks.has(doctorId), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('duplicate events are acknowledged without resolving recipients', async () => {
  forbidFetch();
  try {
    const h = handler({ duplicate: true });
    h.patientLinks.set(patientId, userId);
    const result = await h.instance.handle(event('queue.ticket.called.v1', {
      queueTicketId: 'e11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', patientId, doctorId,
      branchId: 'b11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', ticketNumber: 'A-001',
      calledAt: '2026-12-05T00:00:00Z', callSequence: 1,
    }));
    assert.equal(result.outcome, 'duplicate');
    assert.equal(h.linkSelects, 0);
    assert.deepEqual(h.insertedRecipients, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('missing patient link on appointment events is a transient failure', async () => {
  forbidFetch();
  try {
    const h = handler();
    await assert.rejects(
      h.instance.handle(event('scheduling.appointment.confirmed.v1', {
        appointmentId: 'e11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', patientId, doctorId,
        confirmedAt: '2026-12-05T00:00:00Z',
      })),
      /patient_account_link_not_available/,
    );
    assert.deepEqual(h.insertedRecipients, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('missing patient link on queue ticket events only skips the patient notice', async () => {
  forbidFetch();
  try {
    const h = handler();
    const result = await h.instance.handle(event('queue.ticket.called.v1', {
      queueTicketId: 'e11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', patientId, doctorId,
      branchId: 'b11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', ticketNumber: 'A-001',
      calledAt: '2026-12-05T00:00:00Z', callSequence: 1,
    }));
    assert.equal(result.outcome, 'processed');
    assert.deepEqual(h.insertedRecipients, []);
    assert.notEqual(h.patientLinks.get(patientId), otherUserId);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
