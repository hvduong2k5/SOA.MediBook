-- Demo users for Identity Service (local/demo ONLY — never apply to production).
--
-- Apply order:
--   1. identity_access.sql            (bootstrap schema)
--   2. migrations/001..004_*.sql      (schema completion, incl. ASSIGNED scope IDs + user_patient_profiles)
--   3. seeds/identity_roles_permissions.sql (roles/permissions catalog)
--   4. THIS FILE
--
-- Apply:
--   psql "$IDENTITY_DB_URL" -v ON_ERROR_STOP=1 -f service/identity-service/seeds/demo_users.sql
--
-- All four demo accounts share the password "MediBookDemo123!" (demo only).
-- password_hash below is an argon2id hash (memoryCost=65536, timeCost=3,
-- parallelism=1 — same parameters as AuthService.registerPatient/changePassword)
-- generated locally with the identity-service `argon2` package and verified
-- with argon2.verify(). Re-generate if the password ever needs to change:
--   node -e "require('argon2').hash('MediBookDemo123!',{type:require('argon2').argon2id,memoryCost:65536,timeCost:3,parallelism:1}).then(console.log)"
-- (run inside service/identity-service so node_modules resolves).
--
-- IDs intentionally match web/src/mocks/fixtures/auth.ts demo accounts.
-- Idempotent: re-running this file is a no-op (ON CONFLICT DO NOTHING / WHERE NOT EXISTS).
BEGIN;

INSERT INTO users (
    user_id, username, email, password_hash, status, email_verified_at
) VALUES
    -- argon2id("MediBookDemo123!") — demo only, same hash reused for all 4 demo accounts
    ('00000000-0000-4000-8000-000000000101', 'patient.demo',
     'patient.demo@medibook.local',
     '$argon2id$v=19$m=65536,t=3,p=1$sS69SD2+k+gZFQIov80/lw$UkPBCxMkpjQU1q1zQuC8cLXDSgiwTGk/HdoBOqZEyIQ',
     'ACTIVE', now()),
    ('00000000-0000-4000-8000-000000000102', 'doctor.demo',
     'doctor.demo@medibook.local',
     '$argon2id$v=19$m=65536,t=3,p=1$sS69SD2+k+gZFQIov80/lw$UkPBCxMkpjQU1q1zQuC8cLXDSgiwTGk/HdoBOqZEyIQ',
     'ACTIVE', now()),
    ('00000000-0000-4000-8000-000000000103', 'reception.demo',
     'reception.demo@medibook.local',
     '$argon2id$v=19$m=65536,t=3,p=1$sS69SD2+k+gZFQIov80/lw$UkPBCxMkpjQU1q1zQuC8cLXDSgiwTGk/HdoBOqZEyIQ',
     'ACTIVE', now()),
    ('00000000-0000-4000-8000-000000000104', 'admin.demo',
     'admin.demo@medibook.local',
     '$argon2id$v=19$m=65536,t=3,p=1$sS69SD2+k+gZFQIov80/lw$UkPBCxMkpjQU1q1zQuC8cLXDSgiwTGk/HdoBOqZEyIQ',
     'ACTIVE', now())
ON CONFLICT DO NOTHING;

-- Role grants resolved by role_code (roles are seeded by identity_roles_permissions.sql).
-- granted_by = demo ADMIN user (self-granted bootstrap; required by ck_user_role_scope_shape
-- for BRANCH / ASSIGNED scopes that carry a scope_id).
INSERT INTO user_roles (user_id, role_id, granted_by)
SELECT u.user_id, r.role_id, '00000000-0000-4000-8000-000000000104'::uuid
FROM (VALUES
    ('00000000-0000-4000-8000-000000000101'::uuid, 'PATIENT'),
    ('00000000-0000-4000-8000-000000000102'::uuid, 'DOCTOR'),
    ('00000000-0000-4000-8000-000000000103'::uuid, 'RECEPTIONIST'),
    ('00000000-0000-4000-8000-000000000104'::uuid, 'ADMIN')
) AS m(user_id, role_code)
JOIN users u ON u.user_id = m.user_id
JOIN roles r ON r.role_code = m.role_code
ON CONFLICT (user_id, role_id) DO NOTHING;

-- Data scopes:
--   PATIENT      -> SELF     (scope_id NULL)
--   DOCTOR       -> ASSIGNED (scope_id = Provider doctor UUID; granted_by required by CHECK)
--   RECEPTIONIST -> BRANCH   (scope_id = Provider branch UUID; granted_by required by CHECK)
--   ADMIN        -> GLOBAL   (scope_id NULL)
-- Bare ON CONFLICT DO NOTHING covers both partial unique indexes
-- (uq_user_role_scope_without_id / uq_user_role_scope_with_id).
INSERT INTO user_role_scopes (user_id, role_id, scope_type, scope_id, granted_by)
SELECT m.user_id, r.role_id, m.scope_type, m.scope_id,
       '00000000-0000-4000-8000-000000000104'::uuid
FROM (VALUES
    ('00000000-0000-4000-8000-000000000101'::uuid, 'PATIENT',      'SELF',     NULL::uuid),
    ('00000000-0000-4000-8000-000000000102'::uuid, 'DOCTOR',       'ASSIGNED', '40000000-0000-4000-8000-000000000001'::uuid),
    ('00000000-0000-4000-8000-000000000103'::uuid, 'RECEPTIONIST', 'BRANCH',   '20000000-0000-4000-8000-000000000001'::uuid),
    ('00000000-0000-4000-8000-000000000104'::uuid, 'ADMIN',        'GLOBAL',   NULL::uuid)
) AS m(user_id, role_code, scope_type, scope_id)
JOIN roles r ON r.role_code = m.role_code
ON CONFLICT DO NOTHING;

-- Link demo PATIENT login to the Consumer-owned demo profile so the first
-- login token already carries patientId (SELF claims use this ID).
INSERT INTO user_patient_profiles (user_id, patient_id)
VALUES ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000201')
ON CONFLICT DO NOTHING;

COMMIT;
