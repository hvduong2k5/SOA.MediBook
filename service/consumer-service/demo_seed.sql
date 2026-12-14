-- Consumer Service demo patient profile (local/demo ONLY — synthetic data).
--
-- Apply AFTER consumer.sql (schema). Does NOT modify seed.sql; the two files
-- seed disjoint ID ranges and can be applied in any order.
--
-- Apply:
--   psql "$CONSUMER_DB_URL" -v ON_ERROR_STOP=1 -f service/consumer-service/demo_seed.sql
-- (ensure client encoding is UTF8 so Vietnamese names apply correctly)
--
-- This profile is the Consumer counterpart of the Identity demo patient
-- (user 00000000-0000-4000-8000-000000000101, linked via
-- identity-service/seeds/demo_users.sql -> user_patient_profiles) and matches
-- web/src/mocks/fixtures/patientDashboard.ts (DEMO_PATIENT_ID / DEMO_PATIENT_USER_ID).
-- patient_code follows the Identity register flow convention PAT-<userId>
-- (auth.service createPatientProfile). Idempotent: ON CONFLICT DO NOTHING.
BEGIN;

INSERT INTO patients (
    patient_id, patient_code, user_id, first_name, middle_name, last_name,
    date_of_birth, gender, profile_status, note, created_by_user_id, updated_by_user_id
) VALUES (
    '00000000-0000-4000-8000-000000000201',
    'PAT-00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000101',
    'Demo', 'Văn', 'Nguyễn',
    '1995-04-12', 'MALE', 'ACTIVE',
    'Hồ sơ bệnh nhân demo liên kết tài khoản patient.demo@medibook.local (dữ liệu demo).',
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000101'
)
ON CONFLICT DO NOTHING;

-- Contacts mirror mockPatientContacts for the demo patient (phone + email are
-- each primary for their type, satisfying uq_patient_primary_contact_type).
INSERT INTO patient_contacts (
    contact_id, patient_id, contact_type, contact_value, is_primary, is_verified
) VALUES
    ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000201', 'PHONE', '0901234567', TRUE, TRUE),
    ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000201', 'EMAIL', 'patient.demo@medibook.local', TRUE, TRUE)
ON CONFLICT DO NOTHING;

-- Address mirrors mockPatientAddresses for the demo patient.
INSERT INTO patient_addresses (
    address_id, patient_id, address_type, address_line, ward, district, province, country, is_primary
) VALUES (
    '00000000-0000-4000-8000-000000000311', '00000000-0000-4000-8000-000000000201', 'HOME',
    '120 Nguyễn Đình Chiểu', 'Phường Võ Thị Sáu', 'Quận 3', 'TP. Hồ Chí Minh', 'Vietnam', TRUE
)
ON CONFLICT DO NOTHING;

-- Emergency contact mirrors mockEmergencyContacts for the demo patient.
INSERT INTO patient_emergency_contacts (
    emergency_contact_id, patient_id, full_name, relationship, phone, note
) VALUES (
    '00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000201',
    'Nguyễn Thị Bình', 'Vợ/Chồng', '0912345678', 'Liên hệ khẩn cấp mẫu (dữ liệu demo)'
)
ON CONFLICT DO NOTHING;

INSERT INTO patient_profile_audit (
    patient_id, actor_user_id, action_code, before_data, after_data, reason
)
SELECT
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000101',
    'PATIENT_PROFILE_CREATED',
    NULL,
    '{"patientCode": "PAT-00000000-0000-4000-8000-000000000101", "profileStatus": "ACTIVE"}'::jsonb,
    'Seed hồ sơ bệnh nhân demo liên kết tài khoản IAM'
WHERE NOT EXISTS (
    SELECT 1 FROM patient_profile_audit
    WHERE patient_id = '00000000-0000-4000-8000-000000000201'
      AND action_code = 'PATIENT_PROFILE_CREATED'
);

COMMIT;
