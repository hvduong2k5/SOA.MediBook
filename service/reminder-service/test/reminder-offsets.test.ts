import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import type { DomainEvent } from '../src/reminder-events/domain-event';
import { ReminderEventHandler } from '../src/reminder-events/reminder-event.handler';

const patientId = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';
const userId = 'c91d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';
const appointmentId = 'e11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1';

interface CapturedJob {
  reminderType: string;
  scheduledAt: Date;
}

interface Harness {
  instance: ReminderEventHandler;
  jobs: CapturedJob[];
}

function handler(offsets?: string): Harness {
  const jobs: CapturedJob[] = [];
  const values: Record<string, string> = offsets === undefined ? {} : { REMINDER_OFFSETS: offsets };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService;
  const manager = {
    async query(sql: string, parameters: unknown[] = []) {
      if (sql.includes('INSERT INTO processed_events')) return [{ event_id: 'event-1' }];
      if (sql.includes('FROM notifications')) return [];
      if (sql.includes('INSERT INTO reminder_event_aggregate_versions')) return [{ aggregate_id: appointmentId }];
      if (sql.includes('FROM patient_account_links')) return [{ user_id: userId }];
      if (sql.startsWith('SELECT channel_id')) return [{ channel_id: 'channel-1' }];
      if (sql.includes('COALESCE((SELECT is_enabled')) return [{ enabled: true, opted_out: false }];
      if (sql.includes('SELECT subject_template')) return [{ subject_template: null, body_template: 'notice' }];
      if (sql.includes('INSERT INTO notifications')) {
        return [{ notification_id: 'notification-1', recipient_user_id: parameters[0], notification_type: parameters[1], created_at: new Date('2026-12-05T00:00:00Z') }];
      }
      if (sql.includes('INSERT INTO notification_delivery_logs')) return [];
      if (sql.includes('INSERT INTO reminder_jobs')) {
        jobs.push({ reminderType: String(parameters[0]), scheduledAt: parameters[4] as Date });
        return [];
      }
      if (sql.includes('UPDATE processed_events') || sql.includes('UPDATE reminder_jobs')) return [];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const dataSource = {
    transaction: (work: (manager: EntityManager) => Promise<unknown>) => work(manager as unknown as EntityManager),
  } as unknown as DataSource;
  return { instance: new ReminderEventHandler(dataSource, config), jobs };
}

function appointmentCreated(startsAt: string): DomainEvent {
  return {
    eventId: 'd11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1',
    eventType: 'scheduling.appointment.created.v1',
    eventVersion: 1,
    occurredAt: '2026-12-05T00:00:00Z',
    producer: 'SCHEDULING_QUEUE_SERVICE',
    correlationId: 'correlation-123',
    aggregateId: appointmentId,
    aggregateVersion: 1,
    data: {
      appointmentId, patientId, doctorId: 'a11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1',
      branchId: 'b11d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e1', startsAt,
      endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(),
      timezone: 'Asia/Ho_Chi_Minh', bookingSource: 'ONLINE', appointmentStatus: 'CONFIRMED',
    },
  };
}

test('default 24h/2h offsets keep the T-2h job when the appointment is less than 24h away', async () => {
  const startsAt = new Date(Date.now() + 14 * 3_600_000).toISOString();
  const h = handler();
  await h.instance.handle(appointmentCreated(startsAt));
  assert.deepEqual(h.jobs.map((job) => job.reminderType), ['APPOINTMENT_T_MINUS_120M']);
  assert.equal(h.jobs[0]!.scheduledAt.getTime(), Date.parse(startsAt) - 2 * 3_600_000);
});

test('default 24h/2h offsets schedule both jobs when the appointment is more than 24h away', async () => {
  const startsAt = new Date(Date.now() + 30 * 3_600_000).toISOString();
  const h = handler();
  await h.instance.handle(appointmentCreated(startsAt));
  assert.deepEqual(h.jobs.map((job) => job.reminderType), ['APPOINTMENT_T_MINUS_1440M', 'APPOINTMENT_T_MINUS_120M']);
  assert.deepEqual(h.jobs.map((job) => job.scheduledAt.getTime()), [
    Date.parse(startsAt) - 24 * 3_600_000,
    Date.parse(startsAt) - 2 * 3_600_000,
  ]);
});

test('default 24h/2h offsets skip jobs whose scheduled time has already passed', async () => {
  const startsAt = new Date(Date.now() + 60 * 60_000).toISOString();
  const h = handler();
  await h.instance.handle(appointmentCreated(startsAt));
  assert.deepEqual(h.jobs, []);
});

test('REMINDER_OFFSETS shortens the schedule for integration runs and must be descending', async () => {
  const startsAt = new Date(Date.now() + 15_000).toISOString();
  const shortened = handler('3s,2s');
  await shortened.instance.handle(appointmentCreated(startsAt));
  assert.deepEqual(shortened.jobs.map((job) => job.reminderType), ['APPOINTMENT_T_MINUS_3S', 'APPOINTMENT_T_MINUS_2S']);

  await assert.rejects(handler('2h,24h').instance.handle(appointmentCreated(startsAt)), /invalid_reminder_offsets/);
});
