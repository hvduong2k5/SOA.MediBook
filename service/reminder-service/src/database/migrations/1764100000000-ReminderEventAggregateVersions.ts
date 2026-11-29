import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReminderEventAggregateVersions1764100000000 implements MigrationInterface {
  name = 'ReminderEventAggregateVersions1764100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS reminder_event_aggregate_versions (
      aggregate_id UUID PRIMARY KEY,
      event_type VARCHAR(160) NOT NULL,
      aggregate_version BIGINT NOT NULL CHECK (aggregate_version >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS reminder_event_aggregate_versions');
  }
}
