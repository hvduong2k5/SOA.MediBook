import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ReminderNotificationBaseline1764000000000 implements MigrationInterface {
  name = 'ReminderNotificationBaseline1764000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const sqlPath = resolve(process.cwd(), 'reminder_notification.sql');
    await queryRunner.query(readFileSync(sqlPath, 'utf8'));
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS notification_audit_logs, idempotency_records, processed_events,
        reminder_attempts, reminder_jobs, notification_delivery_logs, notifications,
        opt_outs, notification_preferences, notification_templates, notification_channels CASCADE;
      DROP TYPE IF EXISTS processed_event_status, delivery_status, notification_status, reminder_job_status;
    `);
  }
}
