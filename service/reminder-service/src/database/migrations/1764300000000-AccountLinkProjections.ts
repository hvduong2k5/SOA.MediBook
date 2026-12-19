import { MigrationInterface, QueryRunner } from 'typeorm';

export class AccountLinkProjections1764300000000 implements MigrationInterface {
  name = 'AccountLinkProjections1764300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS patient_account_links (
        patient_id UUID PRIMARY KEY,
        user_id UUID NOT NULL,
        linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS doctor_account_links (
        doctor_id UUID PRIMARY KEY,
        user_id UUID NOT NULL,
        linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS doctor_account_links');
    await queryRunner.query('DROP TABLE IF EXISTS patient_account_links');
  }
}
