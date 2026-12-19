BEGIN;

-- Doctors drive their own queue lifecycle (call next patient, start exam,
-- complete ticket); the seed catalog previously granted only queue.read.assigned,
-- so the doctor UI never showed the call/start buttons.
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM roles r, permissions p
WHERE r.role_code = 'DOCTOR'
  AND p.permission_code IN ('queue.call', 'queue.start', 'queue.complete')
ON CONFLICT DO NOTHING;

COMMIT;
