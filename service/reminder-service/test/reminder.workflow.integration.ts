import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ReminderEventHandler } from '../src/reminder-events/reminder-event.handler';
import { ReminderWorker } from '../src/reminder-events/reminder.worker';
import { DomainEvent } from '../src/reminder-events/domain-event';

const patientId = randomUUID();
const patientAccountId = randomUUID();
const doctorId = randomUUID();
const doctorAccountId = randomUUID();
const branchId = randomUUID();
let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
let dataSource: DataSource;
let handler: ReminderEventHandler;
let worker: ReminderWorker;
const eventIds: string[] = [];
const aggregateIds: string[] = [];
const additionalPatientIds: string[] = [];

function domainEvent(aggregateId: string, aggregateVersion: number, eventType: string, data: Record<string, unknown>): DomainEvent {
  if (!aggregateIds.includes(aggregateId)) aggregateIds.push(aggregateId);
  const eventId = randomUUID();
  eventIds.push(eventId);
  return {
    eventId,
    eventType,
    eventVersion: 1,
    occurredAt: new Date().toISOString(),
    producer: 'scheduling-service',
    correlationId: randomUUID(),
    aggregateId,
    aggregateVersion,
    data,
  };
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.REMINDER_RABBITMQ_ENABLED = 'false';
  process.env.REMINDER_WORKER_ENABLED = 'false';
  process.env.REMINDER_OFFSETS = '3s,2s';
  app = await NestFactory.create(AppModule, { logger: false });
  await app.init();
  dataSource = app.get(DataSource);
  await dataSource.query(
    'INSERT INTO patient_account_links (patient_id, user_id) VALUES ($1, $2) ON CONFLICT (patient_id) DO UPDATE SET user_id = EXCLUDED.user_id',
    [patientId, patientAccountId],
  );
  await dataSource.query(
    'INSERT INTO doctor_account_links (doctor_id, user_id) VALUES ($1, $2) ON CONFLICT (doctor_id) DO UPDATE SET user_id = EXCLUDED.user_id',
    [doctorId, doctorAccountId],
  );
  handler = app.get(ReminderEventHandler);
  worker = app.get(ReminderWorker);
  assert.equal(app.get(ConfigService).get<string>('REMINDER_WORKER_ENABLED'), 'false');
  const channels = await dataSource.query("SELECT channel_id FROM notification_channels WHERE channel_code = 'IN_APP' AND is_active = TRUE");
  assert.ok(channels.length, 'the reminder baseline migration must seed an active IN_APP channel');
  const disabledChannels = await dataSource.query("SELECT channel_code FROM notification_channels WHERE channel_code IN ('EMAIL', 'SMS') AND is_active = FALSE");
  assert.deepEqual(disabledChannels.map((row: { channel_code: string }) => row.channel_code).sort(), ['EMAIL', 'SMS']);
});

after(async () => {
  if (dataSource?.isInitialized) {
    await dataSource.transaction(async (manager) => {
      await manager.query('DELETE FROM notifications WHERE source_event_id = ANY($1::varchar[])', [eventIds]);
      await manager.query('DELETE FROM reminder_jobs WHERE source_event_id = ANY($1::varchar[])', [eventIds]);
      await manager.query("DELETE FROM processed_events WHERE consumer_name = 'reminder-service' AND event_id = ANY($1::varchar[])", [eventIds]);
      await manager.query('DELETE FROM reminder_event_aggregate_versions WHERE aggregate_id = ANY($1::uuid[])', [aggregateIds]);
      await manager.query('DELETE FROM patient_account_links WHERE patient_id = $1', [patientId]);
      await manager.query('DELETE FROM patient_account_links WHERE patient_id = ANY($1::uuid[])', [additionalPatientIds]);
      await manager.query('DELETE FROM doctor_account_links WHERE doctor_id = $1', [doctorId]);
    });
  }
  await app?.close();
});

test('appointment event is deduplicated and due jobs create one in-app delivery per reminder', async () => {
  const appointmentId = randomUUID();
  const startsAt = new Date(Date.now() + 15_000).toISOString();
  const event = domainEvent(appointmentId, 1, 'scheduling.appointment.created.v1', {
    appointmentId, patientId, doctorId, specialtyId: randomUUID(), branchId,
    startsAt, endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(),
    timezone: 'Asia/Ho_Chi_Minh', bookingSource: 'WEB', appointmentStatus: 'CONFIRMED',
  });

  const first = await handler.handle(event);
  const duplicateOne = await handler.handle(event);
  const duplicateTwo = await handler.handle(event);
  assert.equal(first.outcome, 'processed');
  assert.equal(first.notifications.length, 1);
  assert.equal(duplicateOne.outcome, 'duplicate');
  assert.equal(duplicateTwo.outcome, 'duplicate');

  const jobs = await dataSource.query('SELECT reminder_job_id, status FROM reminder_jobs WHERE source_event_id = $1 ORDER BY scheduled_at', [event.eventId]);
  assert.equal(jobs.length, 2, 'the shortened 3s/2s offsets create two reminder jobs');
  assert.deepEqual(jobs.map((job: { status: string }) => job.status), ['PENDING', 'PENDING']);
  const reminderTypes = await dataSource.query('SELECT reminder_type FROM reminder_jobs WHERE source_event_id = $1 ORDER BY reminder_type', [event.eventId]);
  assert.deepEqual(reminderTypes.map((job: { reminder_type: string }) => job.reminder_type), ['APPOINTMENT_T_MINUS_2S', 'APPOINTMENT_T_MINUS_3S']);

  await dataSource.query("UPDATE reminder_jobs SET scheduled_at = now() WHERE source_event_id = $1", [event.eventId]);
  await (worker as unknown as { tick(): Promise<void> }).tick();

  const notifications = await dataSource.query(
    'SELECT recipient_user_id, notification_type FROM notifications WHERE source_event_id = $1 ORDER BY notification_type', [event.eventId],
  );
  const jobState = await dataSource.query('SELECT status, attempt_count, last_error, locked_by FROM reminder_jobs WHERE source_event_id = $1', [event.eventId]);
  const workerAttempts = await dataSource.query(
    `SELECT attempt.outcome, attempt.error_message FROM reminder_attempts AS attempt
     JOIN reminder_jobs AS job ON job.reminder_job_id = attempt.reminder_job_id WHERE job.source_event_id = $1`, [event.eventId],
  );
  assert.equal(notifications.length, 3, `one confirmation plus one notification for each due reminder; jobs=${JSON.stringify(jobState)} attempts=${JSON.stringify(workerAttempts)}`);
  assert.ok(notifications.every((row: { recipient_user_id: string }) => row.recipient_user_id === patientAccountId));
  const deliveries = await dataSource.query(
    `SELECT log.status, channel.channel_code FROM notification_delivery_logs AS log
     JOIN notifications AS notification ON notification.notification_id = log.notification_id
     JOIN notification_channels AS channel ON channel.channel_id = log.channel_id
     WHERE notification.source_event_id = $1 ORDER BY log.delivery_log_id`, [event.eventId],
  );
  assert.equal(deliveries.length, 3);
  assert.ok(deliveries.every((row: { status: string; channel_code: string }) => row.status === 'SENT' && row.channel_code === 'IN_APP'));
  const attempts = await dataSource.query(
    `SELECT COUNT(*)::int AS count FROM reminder_attempts AS attempt
     JOIN reminder_jobs AS job ON job.reminder_job_id = attempt.reminder_job_id WHERE job.source_event_id = $1 AND attempt.outcome = 'SUCCESS'`,
    [event.eventId],
  );
  assert.equal(attempts[0].count, 2);
});

test('Consumer profile-created contract links different patient and IAM IDs and emits one welcome notification', async () => {
  const consumerPatientId = randomUUID();
  const linkedUserId = randomUUID();
  additionalPatientIds.push(consumerPatientId);
  const event = domainEvent(consumerPatientId, 1, 'consumer.patient.profile.created.v1', {
    patientId: consumerPatientId,
    userId: linkedUserId,
    profileCreatedAt: new Date().toISOString(),
    profileStatus: 'ACTIVE',
  });

  const first = await handler.handle(event);
  const duplicateOne = await handler.handle(event);
  const duplicateTwo = await handler.handle(event);
  assert.equal(first.outcome, 'processed');
  assert.equal(duplicateOne.outcome, 'duplicate');
  assert.equal(duplicateTwo.outcome, 'duplicate');

  const link = await dataSource.query('SELECT patient_id, user_id FROM patient_account_links WHERE patient_id=$1', [consumerPatientId]);
  assert.equal(link[0].patient_id, consumerPatientId);
  assert.equal(link[0].user_id, linkedUserId);
  assert.notEqual(link[0].user_id, consumerPatientId);

  const notifications = await dataSource.query(
    'SELECT recipient_user_id, notification_type, payload FROM notifications WHERE source_event_id=$1', [event.eventId],
  );
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].recipient_user_id, linkedUserId);
  assert.equal(notifications[0].notification_type, 'PATIENT_WELCOME');
  assert.equal(notifications[0].payload.eventType, 'consumer.patient.profile.created.v1');
});

test('reschedule and cancellation cancel the previous pending jobs', async () => {
  const appointmentId = randomUUID();
  const initialStartsAt = new Date(Date.now() + 60_000).toISOString();
  const created = domainEvent(appointmentId, 1, 'scheduling.appointment.created.v1', {
    appointmentId, patientId, doctorId, specialtyId: randomUUID(), branchId,
    startsAt: initialStartsAt, endsAt: new Date(Date.parse(initialStartsAt) + 30 * 60_000).toISOString(),
    timezone: 'Asia/Ho_Chi_Minh', bookingSource: 'WEB', appointmentStatus: 'CONFIRMED',
  });
  await handler.handle(created);

  const newStartsAt = new Date(Date.now() + 90_000).toISOString();
  const rescheduled = domainEvent(appointmentId, 2, 'scheduling.appointment.rescheduled.v1', {
    appointmentId, patientId, doctorId, oldStartsAt: initialStartsAt,
    oldEndsAt: new Date(Date.parse(initialStartsAt) + 30 * 60_000).toISOString(),
    newStartsAt, newEndsAt: new Date(Date.parse(newStartsAt) + 30 * 60_000).toISOString(),
    branchId, changedByUserId: patientId,
  });
  await handler.handle(rescheduled);
  await handler.handle(rescheduled);

  const afterReschedule = await dataSource.query(
    'SELECT status, COUNT(*)::int AS count FROM reminder_jobs WHERE target_entity_id = $1 GROUP BY status ORDER BY status', [appointmentId],
  );
  assert.deepEqual(afterReschedule.map((row: { status: string; count: number }) => [row.status, row.count]).sort(), [['CANCELLED', 2], ['PENDING', 2]].sort());

  const cancelled = domainEvent(appointmentId, 3, 'scheduling.appointment.cancelled.v1', {
    appointmentId, patientId, doctorId, startsAt: newStartsAt,
    cancelledAt: new Date().toISOString(), cancelledByUserId: patientId,
  });
  await handler.handle(cancelled);
  const finalJobs = await dataSource.query(
    'SELECT status, COUNT(*)::int AS count FROM reminder_jobs WHERE target_entity_id = $1 GROUP BY status ORDER BY status', [appointmentId],
  );
  assert.deepEqual(finalJobs.map((row: { status: string; count: number }) => [row.status, row.count]), [['CANCELLED', 4]]);
});

test('check-in, call-next, and encounter-published notifications use their contract recipients', async () => {
  const queueTicketId = randomUUID();
  const checkedIn = domainEvent(queueTicketId, 1, 'queue.patient.checked-in.v1', {
    queueTicketId, patientId, doctorId, branchId, checkedInAt: new Date().toISOString(), source: 'APPOINTMENT', ticketNumber: 'A-001',
  });
  const doctorNotice = await handler.handle(checkedIn);
  assert.equal(doctorNotice.notifications.length, 1);
  const doctorRows = await dataSource.query('SELECT recipient_user_id, notification_type FROM notifications WHERE source_event_id = $1', [checkedIn.eventId]);
  assert.equal(doctorRows[0].recipient_user_id, doctorAccountId);
  assert.equal(doctorRows[0].notification_type, 'PATIENT_CHECKED_IN');

  const called = domainEvent(queueTicketId, 2, 'queue.ticket.called.v1', {
    queueTicketId, patientId, doctorId, branchId, roomId: randomUUID(), ticketNumber: 'A-001',
    calledAt: new Date().toISOString(), callSequence: 1,
  });
  await handler.handle(called);
  const patientNotice = await dataSource.query('SELECT recipient_user_id, notification_type FROM notifications WHERE source_event_id = $1', [called.eventId]);
  assert.equal(patientNotice[0].recipient_user_id, patientAccountId);
  assert.equal(patientNotice[0].notification_type, 'QUEUE_TICKET_CALLED');

  const encounterId = randomUUID();
  const published = domainEvent(encounterId, 1, 'clinical.encounter.published.v1', {
    patientId, encounterId, publishedAt: new Date().toISOString(), recordVersion: 1,
  });
  await handler.handle(published);
  const recordNotice = await dataSource.query('SELECT recipient_user_id, notification_type FROM notifications WHERE source_event_id = $1', [published.eventId]);
  assert.equal(recordNotice[0].recipient_user_id, patientAccountId);
  assert.equal(recordNotice[0].notification_type, 'MEDICAL_RECORD_PUBLISHED');
});
