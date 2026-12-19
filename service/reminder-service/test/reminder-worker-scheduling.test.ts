import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { ReminderWorker, schedulingAppointmentUrl } from '../src/reminder-events/reminder.worker';

const appointmentId = 'f41d2b6a-07c3-4e0b-8a37-2f7ca1b4d9e0';

test('Scheduling appointment URL always targets the contract path without duplicating /api/v1', () => {
  assert.equal(schedulingAppointmentUrl('http://scheduling:8082', appointmentId),
    `http://scheduling:8082/api/v1/appointments/${appointmentId}`);
  assert.equal(schedulingAppointmentUrl('http://scheduling:8082/api', appointmentId),
    `http://scheduling:8082/api/v1/appointments/${appointmentId}`);
  assert.equal(schedulingAppointmentUrl('http://scheduling:8082/api/v1/', appointmentId),
    `http://scheduling:8082/api/v1/appointments/${appointmentId}`);
  assert.throws(() => schedulingAppointmentUrl('http://scheduling:8082', null), /missing_appointment_id/);
});

test('appointment verification compares the contract scheduledAt field', async () => {
  const expected = '2026-12-10T10:00:00.000Z';
  const seen: Array<{ url: string; authorization?: string }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    seen.push({ url: String(input), authorization: new Headers(init?.headers).get('authorization') ?? undefined });
    return Response.json({ data: { appointmentStatus: 'CONFIRMED', scheduledAt: '2026-12-10T11:00:00.000Z' } });
  }) as typeof fetch;
  try {
    const values: Record<string, string> = {
      REMINDER_SCHEDULING_API_URL: 'http://scheduling:8082/api',
      REMINDER_SCHEDULING_API_TOKEN: 'service-token',
    };
    const config = { get: (key: string) => values[key] } as unknown as ConfigService;
    const worker = new ReminderWorker({} as DataSource, config);
    const appointmentStillScheduled = (worker as unknown as {
      appointmentStillScheduled(job: {
        appointment_id: string;
        payload: Record<string, unknown>;
      }): Promise<boolean>;
    }).appointmentStillScheduled.bind(worker);
    const job = { appointment_id: appointmentId, payload: { expectedStartsAt: expected, appointmentStatus: 'CONFIRMED' } };

    assert.equal(await appointmentStillScheduled(job), false, 'a moved appointment must not send at the old time');
    assert.equal(seen[0]?.url, `http://scheduling:8082/api/v1/appointments/${appointmentId}`);
    assert.equal(seen[0]?.authorization, 'Bearer service-token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
