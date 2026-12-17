BEGIN;

-- Doctors manage encounter diagnoses (Clinical requires diagnosis.manage);
-- the seed catalog previously omitted it for DOCTOR, blocking the exam flow
-- at "add diagnosis" with 403 after encounter creation succeeded.
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM roles r, permissions p
WHERE r.role_code = 'DOCTOR'
  AND p.permission_code = 'diagnosis.manage'
ON CONFLICT DO NOTHING;

COMMIT;
