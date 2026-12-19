import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReminderEventAggregateEventVersions1764200000000 implements MigrationInterface {
  name = 'ReminderEventAggregateEventVersions1764200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE reminder_event_aggregate_versions DROP CONSTRAINT IF EXISTS reminder_event_aggregate_versions_pkey');
    await queryRunner.query('ALTER TABLE reminder_event_aggregate_versions ADD CONSTRAINT reminder_event_aggregate_versions_pkey PRIMARY KEY (aggregate_id, event_type)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      WITH ranked AS (
        SELECT ctid, ROW_NUMBER() OVER (
          PARTITION BY aggregate_id ORDER BY aggregate_version DESC, event_type
        ) AS position
        FROM reminder_event_aggregate_versions
      )
      DELETE FROM reminder_event_aggregate_versions AS versions
      USING ranked
      WHERE versions.ctid = ranked.ctid AND ranked.position > 1
    `);
    await queryRunner.query('ALTER TABLE reminder_event_aggregate_versions DROP CONSTRAINT IF EXISTS reminder_event_aggregate_versions_pkey');
    await queryRunner.query('ALTER TABLE reminder_event_aggregate_versions ADD CONSTRAINT reminder_event_aggregate_versions_pkey PRIMARY KEY (aggregate_id)');
  }
}
