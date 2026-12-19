BEGIN;

-- Doctors read encounter versions/audit logs (Clinical requires
-- clinical.audit.read); without it getEncounterSummary failed with 403
-- and blocked the publish flow for DOCTOR.
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM roles r, permissions p
WHERE r.role_code = 'DOCTOR'
  AND p.permission_code = 'clinical.audit.read'
ON CONFLICT DO NOTHING;

COMMIT;
