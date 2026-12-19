import { EntitySchema, type EntitySchemaColumnOptions, type EntitySchemaOptions } from 'typeorm';

type Column = EntitySchemaColumnOptions;
type Model = EntitySchemaOptions<Record<string, unknown>>;
const model = (options: Model) => new EntitySchema<Record<string, unknown>>(options);
const uuid = (primary = false): Column => ({ type: 'uuid', primary, generated: primary ? 'uuid' : undefined, default: primary ? 'gen_random_uuid()' : undefined });
const ts = (nullable = false): Column => ({ type: 'timestamptz', nullable, default: nullable ? undefined : 'now()' });
const json = (): Column => ({ type: 'jsonb', default: "'{}'::jsonb" });
const id = (name: string): Column => ({ type: 'uuid', name });

// EntitySchema mappings mirror reminder_notification.sql. Database changes remain migration-owned.
export const reminderEntities = [
  model({ name: 'NotificationChannel', tableName: 'notification_channels', columns: {
    channel_id: uuid(true), channel_code: { type: 'varchar', length: 50, unique: true }, display_name: { type: 'varchar', length: 100 },
    provider_name: { type: 'varchar', length: 100, nullable: true }, is_active: { type: 'boolean', default: false },
    secret_reference: { type: 'varchar', length: 255, nullable: true }, configuration: json(), created_at: ts(), updated_at: ts(),
  } }),
  model({ name: 'NotificationTemplate', tableName: 'notification_templates', columns: {
    template_id: uuid(true), channel_id: id('channel_id'), template_code: { type: 'varchar', length: 120 }, locale: { type: 'varchar', length: 12, default: "'vi-VN'" },
    version: { type: 'integer' }, subject_template: { type: 'text', nullable: true }, body_template: { type: 'text' },
    is_active: { type: 'boolean', default: true }, created_at: ts(), updated_at: ts(),
  }, uniques: [{ name: 'uq_notification_template_version', columns: ['channel_id', 'template_code', 'locale', 'version'] }], relations: {
    channel: { type: 'many-to-one', target: 'NotificationChannel', joinColumn: { name: 'channel_id' }, onDelete: 'RESTRICT' },
  } }),
  model({ name: 'NotificationPreference', tableName: 'notification_preferences', columns: {
    preference_id: uuid(true), user_id: uuid(), channel_id: id('channel_id'), is_enabled: { type: 'boolean', default: true }, updated_at: ts(),
  }, uniques: [{ name: 'uq_notification_preference_user_channel', columns: ['user_id', 'channel_id'] }], relations: {
    channel: { type: 'many-to-one', target: 'NotificationChannel', joinColumn: { name: 'channel_id' }, onDelete: 'RESTRICT' },
  } }),
  model({ name: 'OptOut', tableName: 'opt_outs', columns: {
    opt_out_id: uuid(true), user_id: uuid(), channel_id: id('channel_id'), created_at: ts(),
  }, uniques: [{ name: 'uq_opt_out_user_channel', columns: ['user_id', 'channel_id'] }], relations: {
    channel: { type: 'many-to-one', target: 'NotificationChannel', joinColumn: { name: 'channel_id' }, onDelete: 'RESTRICT' },
  } }),
  model({ name: 'Notification', tableName: 'notifications', columns: {
    notification_id: uuid(true), recipient_user_id: uuid(), notification_type: { type: 'varchar', length: 100 }, title: { type: 'varchar', length: 255 },
    body: { type: 'text' }, payload: json(), source_event_id: { type: 'varchar', length: 160, nullable: true },
    status: { type: 'enum', enum: ['PENDING', 'SENT', 'FAILED', 'READ'], enumName: 'notification_status', default: 'PENDING' },
    read_at: ts(true), sent_at: ts(true), created_at: ts(), updated_at: ts(),
  } }),
  model({ name: 'NotificationDeliveryLog', tableName: 'notification_delivery_logs', columns: {
    delivery_log_id: { type: 'bigint', primary: true, generated: 'increment' }, notification_id: id('notification_id'), channel_id: id('channel_id'),
    attempt_number: { type: 'integer' }, status: { type: 'enum', enum: ['PENDING', 'SENT', 'FAILED'], enumName: 'delivery_status', default: 'PENDING' },
    provider_message_id: { type: 'varchar', length: 255, nullable: true }, failure_code: { type: 'varchar', length: 100, nullable: true },
    response_summary: { type: 'text', nullable: true }, attempted_at: ts(), completed_at: ts(true),
  }, uniques: [{ name: 'uq_notification_delivery_attempt', columns: ['notification_id', 'channel_id', 'attempt_number'] }], relations: {
    notification: { type: 'many-to-one', target: 'Notification', joinColumn: { name: 'notification_id' }, onDelete: 'CASCADE' },
    channel: { type: 'many-to-one', target: 'NotificationChannel', joinColumn: { name: 'channel_id' }, onDelete: 'RESTRICT' },
  } }),
  model({ name: 'ReminderJob', tableName: 'reminder_jobs', columns: {
    reminder_job_id: uuid(true), reminder_type: { type: 'varchar', length: 100 }, target_type: { type: 'varchar', length: 80 },
    target_entity_id: uuid(), appointment_id: { type: 'uuid', nullable: true, asExpression: "CASE WHEN target_type = 'APPOINTMENT' THEN target_entity_id ELSE NULL END", generatedType: 'STORED' }, recipient_user_id: uuid(), scheduled_at: { type: 'timestamptz' },
    status: { type: 'enum', enum: ['PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'CANCELLED', 'FAILED'], enumName: 'reminder_job_status', default: 'PENDING' },
    idempotency_key: { type: 'varchar', length: 180, unique: true }, source_event_id: { type: 'varchar', length: 160, nullable: true }, payload: json(),
    attempt_count: { type: 'integer', default: 0 }, max_attempts: { type: 'integer', default: 5 }, next_attempt_at: ts(true), locked_at: ts(true),
    locked_by: { type: 'varchar', length: 120, nullable: true }, last_error: { type: 'text', nullable: true }, sent_at: ts(true), cancelled_at: ts(true), created_at: ts(), updated_at: ts(),
  }, uniques: [{ name: 'uq_reminder_job_target_time', columns: ['target_type', 'target_entity_id', 'reminder_type', 'scheduled_at'] }] }),
  model({ name: 'ReminderAttempt', tableName: 'reminder_attempts', columns: {
    reminder_attempt_id: { type: 'bigint', primary: true, generated: 'increment' }, reminder_job_id: id('reminder_job_id'), attempt_number: { type: 'integer' },
    outcome: { type: 'varchar', length: 20 }, error_message: { type: 'text', nullable: true }, attempted_at: ts(),
  }, uniques: [{ name: 'uq_reminder_attempt_number', columns: ['reminder_job_id', 'attempt_number'] }], relations: {
    reminderJob: { type: 'many-to-one', target: 'ReminderJob', joinColumn: { name: 'reminder_job_id' }, onDelete: 'CASCADE' },
  } }),
  model({ name: 'ProcessedEvent', tableName: 'processed_events', columns: {
    consumer_name: { type: 'varchar', length: 120, primary: true }, event_id: { type: 'varchar', length: 160, primary: true },
    event_type: { type: 'varchar', length: 160 }, processed_at: ts(),
    status: { type: 'enum', enum: ['PROCESSING', 'SUCCESS', 'IGNORED', 'FAILED'], enumName: 'processed_event_status', default: 'PROCESSING' }, error_message: { type: 'text', nullable: true },
  } }),
  model({ name: 'ReminderEventAggregateVersion', tableName: 'reminder_event_aggregate_versions', columns: {
    aggregate_id: { type: 'uuid', primary: true }, event_type: { type: 'varchar', length: 160, primary: true },
    aggregate_version: { type: 'bigint' }, updated_at: ts(),
  } }),
  model({ name: 'IdempotencyRecord', tableName: 'idempotency_records', columns: {
    idempotency_record_id: uuid(true), principal_id: uuid(), operation_id: { type: 'varchar', length: 160 }, idempotency_key: { type: 'varchar', length: 128 },
    payload_hash: { type: 'char', length: 64 }, response_status: { type: 'smallint', nullable: true }, response_body: { type: 'jsonb', nullable: true },
    created_at: ts(), expires_at: { type: 'timestamptz', default: "now() + INTERVAL '48 hours'" },
  }, uniques: [{ name: 'uq_idempotency_principal_operation_key', columns: ['principal_id', 'operation_id', 'idempotency_key'] }] }),
  model({ name: 'NotificationAuditLog', tableName: 'notification_audit_logs', columns: {
    audit_id: { type: 'bigint', primary: true, generated: 'increment' }, actor_user_id: { type: 'uuid', nullable: true }, entity_type: { type: 'varchar', length: 80 },
    entity_id: { type: 'uuid', nullable: true }, action_code: { type: 'varchar', length: 100 }, metadata: json(), occurred_at: ts(),
  } }),
  model({ name: 'PatientAccountLink', tableName: 'patient_account_links', columns: {
    patient_id: { type: 'uuid', primary: true }, user_id: uuid(), linked_at: ts(), updated_at: ts(),
  } }),
  model({ name: 'DoctorAccountLink', tableName: 'doctor_account_links', columns: {
    doctor_id: { type: 'uuid', primary: true }, user_id: uuid(), linked_at: ts(), updated_at: ts(),
  } }),
];
