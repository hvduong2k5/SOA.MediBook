import 'dotenv/config';
import dataSource from '../src/data-source';

async function expectUniqueViolation(name: string, statement: string): Promise<void> {
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  try {
    await runner.query('SAVEPOINT uniqueness_check');
    await runner.query(statement);
    throw new Error(`${name}: duplicate unexpectedly succeeded`);
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error;
    await runner.query('ROLLBACK TO SAVEPOINT uniqueness_check');
    console.log(`OK unique constraint: ${name}`);
  } finally {
    await runner.rollbackTransaction();
    await runner.release();
  }
}

async function main(): Promise<void> {
  await dataSource.initialize();
  try {
    const [{ channel_id: channelId }] = await dataSource.query(
      "SELECT channel_id FROM notification_channels WHERE channel_code = 'IN_APP'",
    );
    if (!channelId) throw new Error('IN_APP seed channel is missing; run migrations first');
    const preferences: Array<{ channel_code: string; is_enabled: boolean }> = await dataSource.query(`
      SELECT channel.channel_code, preference.is_enabled
      FROM notification_preferences AS preference
      JOIN notification_channels AS channel USING (channel_id)
      WHERE preference.user_id = '00000000-0000-4000-8000-000000000101'
      ORDER BY channel.channel_code
    `);
    if (preferences.length !== 2 || !preferences.some((item) => item.channel_code === 'IN_APP' && item.is_enabled)
      || !preferences.some((item) => item.channel_code === 'EMAIL' && !item.is_enabled)) {
      throw new Error('Demo notification preferences must seed IN_APP=on and EMAIL=off');
    }
    console.log('OK demo preferences: IN_APP enabled, EMAIL disabled');

    await expectUniqueViolation('processed_events(consumer_name, event_id)', `
      INSERT INTO processed_events (consumer_name, event_id, event_type)
      VALUES ('db-verify', 'event-unique-check', 'verify.test');
      INSERT INTO processed_events (consumer_name, event_id, event_type)
      VALUES ('db-verify', 'event-unique-check', 'verify.test');
    `);
    await expectUniqueViolation('notification_templates(channel, code, locale, version)', `
      INSERT INTO notification_templates (channel_id, template_code, locale, version, body_template)
      VALUES ('${channelId}', 'DB_VERIFY_TEMPLATE', 'vi-VN', 987654, 'verify');
      INSERT INTO notification_templates (channel_id, template_code, locale, version, body_template)
      VALUES ('${channelId}', 'DB_VERIFY_TEMPLATE', 'vi-VN', 987654, 'verify');
    `);
    await expectUniqueViolation('reminder_jobs(target, type, scheduled_at)', `
      INSERT INTO reminder_jobs (reminder_type, target_type, target_entity_id, recipient_user_id, scheduled_at, idempotency_key)
      VALUES ('DB_VERIFY', 'APPOINTMENT', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '2099-01-01T00:00:00Z', 'db-verify-1');
      INSERT INTO reminder_jobs (reminder_type, target_type, target_entity_id, recipient_user_id, scheduled_at, idempotency_key)
      VALUES ('DB_VERIFY', 'APPOINTMENT', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '2099-01-01T00:00:00Z', 'db-verify-2');
    `);
    await expectUniqueViolation('notifications(source_event_id, recipient_user_id, notification_type)', `
      INSERT INTO notifications (recipient_user_id, notification_type, title, body, source_event_id)
      VALUES ('00000000-0000-4000-8000-000000000003', 'DB_VERIFY', 'verify', 'verify', 'db-verify-event');
      INSERT INTO notifications (recipient_user_id, notification_type, title, body, source_event_id)
      VALUES ('00000000-0000-4000-8000-000000000003', 'DB_VERIFY', 'verify', 'verify', 'db-verify-event');
    `);
  } finally {
    await dataSource.destroy();
  }
}

void main().catch((error: unknown) => {
  console.error('Database verification failed:', error);
  process.exitCode = 1;
});
