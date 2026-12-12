LOCK TABLE medical_service_branches, service_prices IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM medical_service_branches) OR EXISTS (SELECT 1 FROM service_prices WHERE branch_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Rollback refused: branch-specific services or prices exist; restore a verified backup instead';
  END IF;
END $$;
DROP TABLE medical_service_branches;
DROP INDEX ix_service_prices_branch;
ALTER TABLE service_prices DROP CONSTRAINT ex_service_prices_effective_period, DROP COLUMN branch_id,
  ADD CONSTRAINT service_prices_medical_service_id_effective_from_key UNIQUE (medical_service_id, effective_from),
  ADD CONSTRAINT ex_service_prices_effective_period EXCLUDE USING gist (
    medical_service_id WITH =, daterange(effective_from, effective_to, '[]') WITH &&
  );
