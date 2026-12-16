BEGIN;

-- Receptionists may read Scheduling audit logs at BRANCH scope (filtered by
-- branch_id in Scheduling Service). Admin keeps GLOBAL via the seed catalog.
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM roles r, permissions p
WHERE r.role_code = 'RECEPTIONIST'
  AND p.permission_code = 'scheduling.audit.read'
ON CONFLICT DO NOTHING;

COMMIT;
