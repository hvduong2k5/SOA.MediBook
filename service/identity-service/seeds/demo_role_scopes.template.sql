-- Run with psql variables from real accounts and a real Provider branch ID.
-- Required: patient_user_id, doctor_user_id, doctor_provider_id, receptionist_user_id, admin_user_id,
--           grantor_user_id, receptionist_branch_id.
-- Example: psql "$IDENTITY_DB_URL" -v patient_user_id=<uuid> -v doctor_provider_id=<uuid> ... -f demo_role_scopes.template.sql
-- Never put passwords, generated UUIDs, or placeholder branch IDs in this template.
BEGIN;

INSERT INTO user_roles(user_id, role_id, granted_by)
SELECT :'patient_user_id'::uuid, role_id, :'grantor_user_id'::uuid FROM roles WHERE role_code='PATIENT'
ON CONFLICT (user_id, role_id) DO NOTHING;
INSERT INTO user_role_scopes(user_id, role_id, scope_type, granted_by)
SELECT :'patient_user_id'::uuid, role_id, 'SELF', :'grantor_user_id'::uuid FROM roles WHERE role_code='PATIENT'
ON CONFLICT DO NOTHING;

INSERT INTO user_roles(user_id, role_id, granted_by)
SELECT :'doctor_user_id'::uuid, role_id, :'grantor_user_id'::uuid FROM roles WHERE role_code='DOCTOR'
ON CONFLICT (user_id, role_id) DO NOTHING;
INSERT INTO user_role_scopes(user_id, role_id, scope_type, scope_id, granted_by)
SELECT :'doctor_user_id'::uuid, role_id, 'ASSIGNED', :'doctor_provider_id'::uuid, :'grantor_user_id'::uuid FROM roles WHERE role_code='DOCTOR'
ON CONFLICT DO NOTHING;

INSERT INTO user_roles(user_id, role_id, granted_by)
SELECT :'receptionist_user_id'::uuid, role_id, :'grantor_user_id'::uuid FROM roles WHERE role_code='RECEPTIONIST'
ON CONFLICT (user_id, role_id) DO NOTHING;
INSERT INTO user_role_scopes(user_id, role_id, scope_type, scope_id, granted_by)
SELECT :'receptionist_user_id'::uuid, role_id, 'BRANCH', :'receptionist_branch_id'::uuid, :'grantor_user_id'::uuid
FROM roles WHERE role_code='RECEPTIONIST'
ON CONFLICT DO NOTHING;

INSERT INTO user_roles(user_id, role_id, granted_by)
SELECT :'admin_user_id'::uuid, role_id, :'grantor_user_id'::uuid FROM roles WHERE role_code='ADMIN'
ON CONFLICT (user_id, role_id) DO NOTHING;
INSERT INTO user_role_scopes(user_id, role_id, scope_type, granted_by)
SELECT :'admin_user_id'::uuid, role_id, 'GLOBAL', :'grantor_user_id'::uuid FROM roles WHERE role_code='ADMIN'
ON CONFLICT DO NOTHING;

COMMIT;
