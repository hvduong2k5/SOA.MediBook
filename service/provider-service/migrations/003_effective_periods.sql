SELECT pg_advisory_xact_lock(hashtext('provider-write'));
LOCK TABLE doctor_assignments, service_prices IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
    conflict RECORD;
BEGIN
    SELECT a.assignment_id AS first_id, b.assignment_id AS second_id INTO conflict
    FROM doctor_assignments a
    JOIN doctor_assignments b ON a.assignment_id < b.assignment_id
        AND a.doctor_id = b.doctor_id AND a.branch_id = b.branch_id
        AND a.room_id IS NOT DISTINCT FROM b.room_id
        AND daterange(a.valid_from, a.valid_to, '[]') && daterange(b.valid_from, b.valid_to, '[]')
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23P01',
            MESSAGE = 'Existing doctor assignments have overlapping effective periods',
            DETAIL = format('doctor_assignments: %s overlaps %s', conflict.first_id, conflict.second_id);
    END IF;

    SELECT a.service_price_id AS first_id, b.service_price_id AS second_id INTO conflict
    FROM service_prices a
    JOIN service_prices b ON a.service_price_id < b.service_price_id
        AND a.medical_service_id = b.medical_service_id
        AND daterange(a.effective_from, a.effective_to, '[]') && daterange(b.effective_from, b.effective_to, '[]')
    LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23P01',
            MESSAGE = 'Existing service prices have overlapping effective periods',
            DETAIL = format('service_prices: %s overlaps %s', conflict.first_id, conflict.second_id);
    END IF;
END;
$$;

ALTER TABLE doctor_assignments ADD CONSTRAINT ex_doctor_assignments_effective_period
    EXCLUDE USING gist (
        doctor_id WITH =,
        branch_id WITH =,
        (COALESCE(room_id::text, '')) WITH =,
        daterange(valid_from, valid_to, '[]') WITH &&
    );

ALTER TABLE service_prices ADD CONSTRAINT ex_service_prices_effective_period
    EXCLUDE USING gist (
        medical_service_id WITH =,
        daterange(effective_from, effective_to, '[]') WITH &&
    );
