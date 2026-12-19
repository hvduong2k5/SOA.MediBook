SELECT pg_advisory_xact_lock(hashtext('provider-write'));

CREATE TABLE medical_service_branches (
    medical_service_id UUID NOT NULL REFERENCES medical_services(medical_service_id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(branch_id) ON DELETE RESTRICT,
    PRIMARY KEY (medical_service_id, branch_id)
);
CREATE INDEX ix_medical_service_branches_branch
    ON medical_service_branches (branch_id, medical_service_id);

ALTER TABLE service_prices
    ADD COLUMN branch_id UUID REFERENCES branches(branch_id) ON DELETE RESTRICT,
    DROP CONSTRAINT service_prices_medical_service_id_effective_from_key,
    DROP CONSTRAINT ex_service_prices_effective_period,
    ADD CONSTRAINT ex_service_prices_effective_period
        EXCLUDE USING gist (
            medical_service_id WITH =,
            (COALESCE(branch_id::text, '')) WITH =,
            daterange(effective_from, effective_to, '[]') WITH &&
        );
CREATE INDEX ix_service_prices_branch
    ON service_prices (branch_id, medical_service_id, effective_from DESC);
