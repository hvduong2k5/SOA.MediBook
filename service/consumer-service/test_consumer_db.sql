-- Consumer Service DB Constraint & Idempotency Verification Script
-- Run against consumer_db after applying consumer.sql and seed.sql.
-- Wrapped in a transaction that rolls back test mutations at the end.

BEGIN;

DO $$
DECLARE
    v_test_patient_1 UUID := '99999999-1111-4111-8111-111111111101';
    v_test_patient_2 UUID := '99999999-1111-4111-8111-111111111102';
    v_test_user_id   UUID := '99999999-aaaa-4aaa-8aaa-aaaaaaaaaa99';
    v_ttl_hours      DOUBLE PRECISION;
    v_idem_max_len   INTEGER;
    v_plan_line      TEXT;
    v_patient_plan   TEXT := '';
    v_contact_plan   TEXT := '';
    v_match_count    INTEGER;
BEGIN
    -- 1. Walk-in patients (multiple rows with user_id IS NULL) must succeed
    INSERT INTO patients (patient_id, patient_code, user_id, first_name, middle_name, last_name)
    VALUES
        (v_test_patient_1, 'BN-TEST-0001', v_test_user_id, 'Test', 'MidTest', 'One'),
        (v_test_patient_2, 'BN-TEST-0002', NULL, 'WalkIn', NULL, 'Two');

    INSERT INTO patients (patient_code, user_id, first_name, last_name)
    VALUES ('BN-TEST-0003', NULL, 'WalkIn', 'Three');

    -- 2. Unique patient_code must fail on duplicate
    BEGIN
        INSERT INTO patients (patient_code, user_id, first_name, last_name)
        VALUES ('BN-TEST-0001', NULL, 'Dup', 'Code');
        RAISE EXCEPTION 'Expected unique violation for duplicate patient_code';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- 3. Unique user_id must fail on duplicate non-null user_id
    BEGIN
        INSERT INTO patients (patient_code, user_id, first_name, last_name)
        VALUES ('BN-TEST-0004', v_test_user_id, 'Dup', 'User');
        RAISE EXCEPTION 'Expected unique violation for duplicate user_id';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- 4. Partial unique index on patient_contacts (only one is_primary=TRUE per patient_id + contact_type)
    INSERT INTO patient_contacts (patient_id, contact_type, contact_value, is_primary)
    VALUES (v_test_patient_1, 'PHONE', '0999000001', TRUE);

    -- Second primary PHONE for same patient must fail
    BEGIN
        INSERT INTO patient_contacts (patient_id, contact_type, contact_value, is_primary)
        VALUES (v_test_patient_1, 'PHONE', '0999000002', TRUE);
        RAISE EXCEPTION 'Expected unique violation for second primary PHONE contact';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- Primary EMAIL or non-primary PHONE for same patient must succeed
    INSERT INTO patient_contacts (patient_id, contact_type, contact_value, is_primary)
    VALUES
        (v_test_patient_1, 'EMAIL', 'test1@medibook.local', TRUE),
        (v_test_patient_1, 'PHONE', '0999000002', FALSE);

    -- Duplicate (patient_id, contact_type, contact_value) must fail
    BEGIN
        INSERT INTO patient_contacts (patient_id, contact_type, contact_value, is_primary)
        VALUES (v_test_patient_1, 'PHONE', '0999000002', FALSE);
        RAISE EXCEPTION 'Expected unique violation for duplicate (patient_id, contact_type, contact_value)';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- 5. Partial unique index on patient_addresses (only one is_primary=TRUE per patient_id)
    INSERT INTO patient_addresses (patient_id, address_type, address_line, is_primary)
    VALUES (v_test_patient_1, 'HOME', '10 Test Street', TRUE);

    BEGIN
        INSERT INTO patient_addresses (patient_id, address_type, address_line, is_primary)
        VALUES (v_test_patient_1, 'MAILING', '20 Test Street', TRUE);
        RAISE EXCEPTION 'Expected unique violation for second primary address';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- 6. Audit log JSONB + reason
    INSERT INTO patient_profile_audit (patient_id, actor_user_id, action_code, before_data, after_data, reason)
    VALUES (
        v_test_patient_1,
        v_test_user_id,
        'TEST_AUDIT',
        '{"profileStatus": "PENDING_VERIFICATION"}'::jsonb,
        '{"profileStatus": "ACTIVE"}'::jsonb,
        'Unit test audit JSONB'
    );

    -- 7. Idempotency records unique triple + 48h TTL + completion check
    INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash)
    VALUES ('user:' || v_test_user_id::text, 'createPatient', 'idem-key-001', repeat('a', 64));

    SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) / 3600.0
    INTO v_ttl_hours
    FROM idempotency_records
    WHERE idempotency_key = 'idem-key-001';

    IF ABS(v_ttl_hours - 48.0) > 0.1 THEN
        RAISE EXCEPTION 'Expected 48h TTL on idempotency_records, got %', v_ttl_hours;
    END IF;

    BEGIN
        INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash)
        VALUES ('user:' || v_test_user_id::text, 'createPatient', 'idem-key-001', repeat('a', 64));
        RAISE EXCEPTION 'Expected unique violation on idempotency triple';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- 8. Idempotency-Key length boundary (contract maxLength = 128) & completion check
    SELECT character_maximum_length
    INTO v_idem_max_len
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'idempotency_records'
      AND column_name = 'idempotency_key';

    IF v_idem_max_len <> 128 THEN
        RAISE EXCEPTION 'Expected idempotency_records.idempotency_key length 128, got %', v_idem_max_len;
    END IF;

    INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash)
    VALUES ('user:' || v_test_user_id::text, 'createPatient', repeat('k', 128), repeat('b', 64));

    BEGIN
        INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash)
        VALUES ('user:' || v_test_user_id::text, 'createPatient', repeat('k', 129), repeat('c', 64));
        RAISE EXCEPTION 'Expected string_data_right_truncation for 129-char idempotency_key';
    EXCEPTION WHEN string_data_right_truncation THEN
        NULL;
    END;

    BEGIN
        INSERT INTO idempotency_records (principal_key, operation_scope, idempotency_key, request_hash, state)
        VALUES ('user:' || v_test_user_id::text, 'createPatient', 'idem-key-invalid-completed', repeat('d', 64), 'COMPLETED');
        RAISE EXCEPTION 'Expected check_violation on ck_idempotency_completion';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    -- 9. Trigram GIN search index verification via EXPLAIN on representative dataset
    INSERT INTO patients (patient_code, user_id, first_name, middle_name, last_name)
    SELECT
        'BN-SYN-' || lpad(g::text, 5, '0'),
        NULL,
        'First' || g::text,
        'Mid' || g::text,
        'Last' || g::text
    FROM generate_series(1, 20000) AS g;

    INSERT INTO patient_contacts (patient_id, contact_type, contact_value, is_primary)
    SELECT
        p.patient_id,
        'PHONE',
        '098' || lpad((row_number() OVER ())::text, 7, '0'),
        TRUE
    FROM patients p
    WHERE p.patient_code LIKE 'BN-SYN-%';

    PERFORM gin_clean_pending_list('ix_patients_code_trgm');
    PERFORM gin_clean_pending_list('ix_patients_first_name_trgm');
    PERFORM gin_clean_pending_list('ix_patients_last_name_trgm');
    PERFORM gin_clean_pending_list('ix_patients_middle_name_trgm');
    PERFORM gin_clean_pending_list('ix_patients_full_name_trgm');
    PERFORM gin_clean_pending_list('ix_patient_contacts_value_trgm');

    ANALYZE patients;
    ANALYZE patient_contacts;

    SELECT COUNT(*)
    INTO v_match_count
    FROM patients p
    WHERE (
        p.patient_code ILIKE '%BN-TEST-0001%'
        OR p.first_name ILIKE '%BN-TEST-0001%'
        OR p.last_name ILIKE '%BN-TEST-0001%'
        OR COALESCE(p.middle_name, '') ILIKE '%BN-TEST-0001%'
        OR (p.last_name || ' ' || COALESCE(p.middle_name || ' ', '') || p.first_name) ILIKE '%BN-TEST-0001%'
    );
    IF v_match_count <> 1 THEN
        RAISE EXCEPTION 'Expected 1 matching test patient for BN-TEST-0001, got %', v_match_count;
    END IF;

    SELECT COUNT(*)
    INTO v_match_count
    FROM patients p
    WHERE (p.last_name || ' ' || COALESCE(p.middle_name || ' ', '') || p.first_name) ILIKE '%One MidTest Test%';
    IF v_match_count <> 1 THEN
        RAISE EXCEPTION 'Expected 1 matching test patient for full name search, got %', v_match_count;
    END IF;

    FOR v_plan_line IN EXECUTE $q$
        EXPLAIN (FORMAT TEXT)
        SELECT p.patient_id
        FROM patients p
        WHERE (
            p.patient_code ILIKE '%BN-TEST-0001%'
            OR p.first_name ILIKE '%BN-TEST-0001%'
            OR p.last_name ILIKE '%BN-TEST-0001%'
            OR COALESCE(p.middle_name, '') ILIKE '%BN-TEST-0001%'
            OR (p.last_name || ' ' || COALESCE(p.middle_name || ' ', '') || p.first_name) ILIKE '%BN-TEST-0001%'
        )
    $q$ LOOP
        v_patient_plan := v_patient_plan || v_plan_line || E'\n';
    END LOOP;

    IF position('ix_patients_code_trgm' in v_patient_plan) = 0
       OR position('ix_patients_first_name_trgm' in v_patient_plan) = 0
       OR position('ix_patients_last_name_trgm' in v_patient_plan) = 0
       OR position('ix_patients_middle_name_trgm' in v_patient_plan) = 0
       OR position('ix_patients_full_name_trgm' in v_patient_plan) = 0 THEN
        RAISE EXCEPTION 'Expected all 5 patient GIN trigram indexes in EXPLAIN plan, got:%', E'\n' || v_patient_plan;
    END IF;

    FOR v_plan_line IN EXECUTE $q$
        EXPLAIN (FORMAT TEXT)
        SELECT pc.patient_id
        FROM patient_contacts pc
        WHERE pc.contact_value ILIKE '%0999000001%'
    $q$ LOOP
        v_contact_plan := v_contact_plan || v_plan_line || E'\n';
    END LOOP;

    IF position('ix_patient_contacts_value_trgm' in v_contact_plan) = 0 THEN
        RAISE EXCEPTION 'Expected ix_patient_contacts_value_trgm in EXPLAIN plan, got:%', E'\n' || v_contact_plan;
    END IF;

    RAISE NOTICE 'ALL CONSUMER DB CONSTRAINT & INDEX TESTS PASSED!';
END $$;

ROLLBACK;
