-- Demo/fullstack bootstrap for the Reminder account-link projections.
--
-- The demo patient is seeded directly into Identity and Consumer (see
-- service/identity-service/seeds/demo_users.sql: user
-- 00000000-0000-4000-8000-000000000101 is linked to Consumer patient
-- 00000000-0000-4000-8000-000000000201). Because no
-- consumer.patient.profile.created.v1 event is emitted for SQL-seeded
-- profiles, the Reminder projection stays empty and every Scheduling/Clinical
-- event for the demo patient fails with patient_account_link_not_available.
--
-- Apply after the schema migrations, against reminder_notification_db:
--   psql "$REMINDER_DB_URL" -f seeds/demo_account_links.sql
-- Never apply this file to a shared or production database.

INSERT INTO patient_account_links (patient_id, user_id)
VALUES ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000101')
ON CONFLICT (patient_id) DO UPDATE SET user_id = EXCLUDED.user_id, updated_at = now()
WHERE patient_account_links.user_id <> EXCLUDED.user_id;
