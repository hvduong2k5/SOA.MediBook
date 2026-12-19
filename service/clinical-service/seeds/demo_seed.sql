-- Clinical Service demo seed for the standard demo accounts (idempotent, synthetic data only).
-- Apply AFTER clinical.sql and seed.sql:
--   psql "$CLINICAL_DB_URL" -X -v ON_ERROR_STOP=1 -f service/clinical-service/clinical.sql
--   psql "$CLINICAL_DB_URL" -X -v ON_ERROR_STOP=1 -f service/clinical-service/seed.sql
--   psql "$CLINICAL_DB_URL" -X -v ON_ERROR_STOP=1 -f service/clinical-service/seeds/demo_seed.sql
-- Safe to re-run: every INSERT below uses ON CONFLICT ... DO NOTHING (audit log uses NOT EXISTS).
--
-- Standard demo IDs (shared across services, see task/coordinator brief):
--   patient (Consumer): 00000000-0000-4000-8000-000000000201
--   doctor:             40000000-0000-4000-8000-000000000001
--   branch (Branch1):   20000000-0000-4000-8000-000000000001
--   specialty (Noi):    30000000-0000-4000-8000-000000000001
-- Encounter IDs chosen for this seed (suffix 0201 mirrors the demo patient):
--   encounter_id    e1000000-0000-4000-8000-000000000201  (code ENC-DEMO-0201)
--   queue_ticket_id a1000000-0000-4000-8000-000000000201  (external Scheduling ID, UNIQUE)
--   test_order      e6000000-0000-4000-8000-000000000201  (code ORD-DEMO-0201)
--   order_item      e7000000-0000-4000-8000-000000000201
--   test_result     e8000000-0000-4000-8000-000000000201
--
-- Status notes:
-- - The patient-facing API only returns encounters with status = 'PUBLISHED'
--   (listMyPublishedEncounters / loadAndAuthorizeEncounter READ self check), so this
--   encounter is inserted directly as PUBLISHED with completed_at set ("completed + published").
--   The trg_guard_published_* triggers only fire BEFORE UPDATE OR DELETE, so a direct
--   INSERT of a PUBLISHED row and its children is valid -- same pattern as seed.sql.
--   (No session_replication_role trick is used or needed.)
-- - test_results.result_status has no 'VERIFIED' enum value; the verified state in this
--   schema is result_status = 'FINAL' with verified_by_user_id/verified_at set
--   (diagnostics.service allows patient SELF only FINAL/AMENDED + verified_at NOT NULL).

BEGIN;

-- First test_catalog item from seed.sql (LAB-CBC). Upserted defensively so the FK below
-- holds even if this file is applied before seed.sql; a no-op when seed.sql already ran.
INSERT INTO test_catalog (test_catalog_id, test_code, test_name, category, description, is_active)
VALUES
    ('c1000000-0000-4000-8000-000000000001', 'LAB-CBC', 'Công thức máu toàn phần (CBC)', 'HEMATOLOGY', 'Đánh giá hồng cầu, bạch cầu, tiểu cầu', TRUE)
ON CONFLICT (test_code) DO NOTHING;

-- One COMPLETED + PUBLISHED encounter for the demo patient.
INSERT INTO medical_encounters (
    encounter_id, encounter_code, queue_ticket_id, patient_id, doctor_id,
    specialty_id, branch_id, room_id, status, chief_complaint,
    started_at, completed_at, published_at, published_by_user_id, record_version,
    created_by_user_id, updated_by_user_id, created_at, updated_at
) VALUES (
    'e1000000-0000-4000-8000-000000000201',
    'ENC-DEMO-0201',
    'a1000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000201',
    '40000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    NULL,
    'PUBLISHED',
    'Khám sức khỏe định kỳ (dữ liệu demo)',
    now() - INTERVAL '2 hours',
    now() - INTERVAL '1 hour',
    now() - INTERVAL '55 minutes',
    '40000000-0000-4000-8000-000000000001',
    1,
    '40000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    now() - INTERVAL '2 hours',
    now() - INTERVAL '55 minutes'
) ON CONFLICT (encounter_code) DO NOTHING;

INSERT INTO clinical_notes (note_id, encounter_id, note_type, content, author_user_id, created_at, updated_at)
VALUES (
    'e2000000-0000-4000-8000-000000000201',
    'e1000000-0000-4000-8000-000000000201',
    'SUMMARY',
    'Tổng trạng ổn định, các chỉ số xét nghiệm cơ bản trong giới hạn bình thường (demo).',
    '40000000-0000-4000-8000-000000000001',
    now() - INTERVAL '65 minutes',
    now() - INTERVAL '65 minutes'
) ON CONFLICT (note_id) DO NOTHING;

INSERT INTO diagnoses (diagnosis_id, encounter_id, diagnosis_code, diagnosis_name, diagnosis_kind, diagnosed_by_user_id, diagnosed_at)
VALUES (
    'e5000000-0000-4000-8000-000000000201',
    'e1000000-0000-4000-8000-000000000201',
    'Z00.0',
    'Khám sức khỏe tổng quát định kỳ (demo)',
    'PRIMARY',
    '40000000-0000-4000-8000-000000000001',
    now() - INTERVAL '65 minutes'
) ON CONFLICT (diagnosis_id) DO NOTHING;

INSERT INTO test_orders (test_order_id, encounter_id, order_code, ordered_by_user_id, status, clinical_indication, ordered_at, completed_at)
VALUES (
    'e6000000-0000-4000-8000-000000000201',
    'e1000000-0000-4000-8000-000000000201',
    'ORD-DEMO-0201',
    '40000000-0000-4000-8000-000000000001',
    'COMPLETED',
    'Khám sức khỏe định kỳ (demo)',
    now() - INTERVAL '90 minutes',
    now() - INTERVAL '65 minutes'
) ON CONFLICT (order_code) DO NOTHING;

INSERT INTO test_order_items (test_order_item_id, test_order_id, test_catalog_id, test_code_snapshot, test_name_snapshot, status, created_at)
VALUES (
    'e7000000-0000-4000-8000-000000000201',
    'e6000000-0000-4000-8000-000000000201',
    'c1000000-0000-4000-8000-000000000001',
    'LAB-CBC',
    'Công thức máu toàn phần (CBC)',
    'COMPLETED',
    now() - INTERVAL '90 minutes'
) ON CONFLICT (test_order_item_id) DO NOTHING;

-- Verified result: FINAL + verified_by/verified_at (schema has no 'VERIFIED' status).
INSERT INTO test_results (test_result_id, test_order_item_id, result_status, result_summary, result_data, performed_at, verified_by_user_id, verified_at, created_at, updated_at)
VALUES (
    'e8000000-0000-4000-8000-000000000201',
    'e7000000-0000-4000-8000-000000000201',
    'FINAL',
    'Công thức máu trong giới hạn bình thường (demo)',
    '{"hemoglobinGL": 138, "wbcGigaL": 6.8, "plateletsGigaL": 245, "referenceRange": "Hemoglobin 120-155 g/L; WBC 4.0-10.0; PLT 150-400"}'::jsonb,
    now() - INTERVAL '70 minutes',
    '40000000-0000-4000-8000-000000000001',
    now() - INTERVAL '65 minutes',
    now() - INTERVAL '70 minutes',
    now() - INTERVAL '65 minutes'
) ON CONFLICT (test_result_id) DO NOTHING;

INSERT INTO medical_record_versions (version_id, encounter_id, version_number, snapshot, version_reason, created_by_user_id, created_at)
VALUES (
    'ec000000-0000-4000-8000-000000000201',
    'e1000000-0000-4000-8000-000000000201',
    1,
    '{"encounterCode": "ENC-DEMO-0201", "status": "PUBLISHED", "recordVersion": 1}'::jsonb,
    'Initial publish (demo)',
    '40000000-0000-4000-8000-000000000001',
    now() - INTERVAL '55 minutes'
) ON CONFLICT (encounter_id, version_number) DO NOTHING;

INSERT INTO clinical_audit_logs (encounter_id, patient_id, actor_user_id, action_code, resource_type, resource_id, metadata, reason)
SELECT
    'e1000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000201',
    '40000000-0000-4000-8000-000000000001',
    'ENCOUNTER_PUBLISHED',
    'Encounter',
    'e1000000-0000-4000-8000-000000000201',
    '{"recordVersion": 1}'::jsonb,
    'Seed published demo encounter for standard demo patient'
WHERE NOT EXISTS (
    SELECT 1 FROM clinical_audit_logs
    WHERE encounter_id = 'e1000000-0000-4000-8000-000000000201'
      AND action_code = 'ENCOUNTER_PUBLISHED'
);

COMMIT;
