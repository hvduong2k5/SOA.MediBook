BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN CREATE TYPE session_status AS ENUM ('ACTIVE', 'REVOKED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Normalize legacy placeholders before enforcing the same non-empty unique phone
-- invariant as the bootstrap schema. Preserve duplicate contact data for operator
-- review instead of silently assigning one person's phone to another account.
UPDATE users SET phone = NULL, phone_verified_at = NULL
WHERE phone IS NOT NULL AND btrim(phone) = '' AND email IS NOT NULL;
WITH ranked_phones AS (
    SELECT user_id, email,
           row_number() OVER (PARTITION BY phone ORDER BY (email IS NULL) DESC, created_at, user_id) AS position
    FROM users
    WHERE phone IS NOT NULL
)
UPDATE users u
SET phone = NULL, phone_verified_at = NULL
FROM ranked_phones ranked
WHERE ranked.user_id = u.user_id AND ranked.position > 1 AND ranked.email IS NOT NULL;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE phone IS NOT NULL AND btrim(phone) = '') THEN
        RAISE EXCEPTION 'Cannot normalize blank phone values: add a valid email or resolve the affected account before retrying migration';
    END IF;
    IF EXISTS (
        SELECT 1 FROM users
        WHERE phone IS NOT NULL
        GROUP BY phone HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Cannot enforce uq_users_phone: duplicate non-empty phone values exist; resolve duplicates before retrying migration';
    END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone ON users(phone);
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname = 'uq_users_phone') THEN
        ALTER TABLE users ADD CONSTRAINT uq_users_phone UNIQUE USING INDEX uq_users_phone;
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS ix_users_status ON users(status);
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname = 'ck_users_contact') THEN
        ALTER TABLE users ADD CONSTRAINT ck_users_contact CHECK (email IS NOT NULL OR phone IS NOT NULL);
    END IF;
END $$;

ALTER TABLE roles ADD COLUMN IF NOT EXISTS role_code VARCHAR(50);
ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE roles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE roles
SET role_code = CASE
    WHEN lower(btrim(role_name)) IN ('patient', 'bệnh nhân') THEN 'PATIENT'
    WHEN lower(btrim(role_name)) IN ('doctor', 'bác sĩ') THEN 'DOCTOR'
    WHEN lower(btrim(role_name)) IN ('receptionist', 'lễ tân') THEN 'RECEPTIONIST'
    WHEN lower(btrim(role_name)) IN ('administrator', 'admin', 'quản trị viên') THEN 'ADMIN'
    ELSE COALESCE(NULLIF(upper(regexp_replace(btrim(role_name), '[^A-Za-z0-9]+', '_', 'g')), '_'),
                  'LEGACY_' || upper(substr(md5(role_id::text), 1, 12)))
END
WHERE role_code IS NULL OR btrim(role_code) = '';
-- Older labels can normalize to the same code (for example accented names).
-- Keep one deterministic code and give other legacy rows stable, collision-safe IDs.
WITH duplicate_codes AS (
    SELECT role_id, row_number() OVER (PARTITION BY role_code ORDER BY role_id) AS position
    FROM roles
)
UPDATE roles r
SET role_code = 'LEGACY_' || upper(substr(md5(r.role_id::text), 1, 12))
FROM duplicate_codes d
WHERE d.role_id = r.role_id AND d.position > 1;
ALTER TABLE roles ALTER COLUMN role_code SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_role_code ON roles(role_code);
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'roles'::regclass AND conname = 'uq_roles_role_code') THEN
        ALTER TABLE roles ADD CONSTRAINT uq_roles_role_code UNIQUE USING INDEX uq_roles_role_code;
    END IF;
END $$;

ALTER TABLE permissions ADD COLUMN IF NOT EXISTS permission_name VARCHAR(150);
UPDATE permissions SET permission_name = initcap(replace(permission_code, '.', ' ')) WHERE permission_name IS NULL;
ALTER TABLE permissions ALTER COLUMN permission_name SET NOT NULL;
ALTER TABLE permissions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='user_roles' AND column_name='created_at')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='user_roles' AND column_name='granted_at') THEN
        ALTER TABLE user_roles RENAME COLUMN created_at TO granted_at;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='role_permissions' AND column_name='created_at')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='role_permissions' AND column_name='granted_at') THEN
        ALTER TABLE role_permissions RENAME COLUMN created_at TO granted_at;
    END IF;
END $$;
ALTER TABLE user_roles ADD COLUMN IF NOT EXISTS granted_by UUID;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='user_roles'::regclass AND conname='fk_user_roles_granted_by') THEN
        ALTER TABLE user_roles ADD CONSTRAINT fk_user_roles_granted_by FOREIGN KEY (granted_by) REFERENCES users(user_id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$ BEGIN
    IF to_regclass('password_reset_tokens') IS NOT NULL
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='password_reset_tokens' AND column_name='token_id')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='password_reset_tokens' AND column_name='reset_token_id') THEN
        ALTER TABLE password_reset_tokens RENAME COLUMN token_id TO reset_token_id;
    END IF;
END $$;
ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS reset_token_id UUID DEFAULT gen_random_uuid();
ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS used_at TIMESTAMPTZ;
ALTER TABLE password_reset_tokens ALTER COLUMN reset_token_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_password_reset_tokens_token_hash ON password_reset_tokens(token_hash);
CREATE INDEX IF NOT EXISTS ix_password_reset_tokens_user_id ON password_reset_tokens(user_id);
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'password_reset_tokens'::regclass AND conname = 'ck_reset_expiry') THEN
        ALTER TABLE password_reset_tokens ADD CONSTRAINT ck_reset_expiry CHECK (expires_at > created_at);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS user_sessions (
    session_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    refresh_token_hash TEXT NOT NULL UNIQUE,
    consumed_refresh_token_hashes TEXT[] NOT NULL DEFAULT '{}',
    status session_status NOT NULL DEFAULT 'ACTIVE',
    ip_address INET,
    user_agent TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS consumed_refresh_token_hashes TEXT[] NOT NULL DEFAULT '{}';
DO $$ BEGIN
    IF to_regclass('refresh_tokens') IS NOT NULL THEN
        INSERT INTO user_sessions(session_id, user_id, refresh_token_hash, status, expires_at, revoked_at, created_at)
        SELECT token_id, user_id, token_hash,
               CASE WHEN revoked_at IS NOT NULL THEN 'REVOKED'::session_status
                    WHEN expires_at <= now() THEN 'EXPIRED'::session_status
                    ELSE 'ACTIVE'::session_status END,
               expires_at, revoked_at, created_at
        FROM refresh_tokens
        ON CONFLICT (session_id) DO NOTHING;
        IF EXISTS (
            SELECT 1
            FROM refresh_tokens old
            LEFT JOIN user_sessions migrated ON migrated.session_id = old.token_id
            WHERE migrated.session_id IS NULL
               OR migrated.user_id <> old.user_id
               OR migrated.refresh_token_hash <> old.token_hash
        ) THEN
            RAISE EXCEPTION 'refresh_tokens migration verification failed; source table was retained';
        END IF;
        DROP TABLE refresh_tokens;
    END IF;
END $$;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='user_sessions'::regclass AND conname = 'ck_session_expiry') THEN
        ALTER TABLE user_sessions ADD CONSTRAINT ck_session_expiry CHECK (expires_at > created_at);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='user_sessions'::regclass AND conname = 'ck_session_revocation') THEN
        ALTER TABLE user_sessions ADD CONSTRAINT ck_session_revocation CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS ix_user_sessions_user_status ON user_sessions(user_id, status);
CREATE INDEX IF NOT EXISTS ix_user_sessions_expires_at ON user_sessions(expires_at);
CREATE INDEX IF NOT EXISTS ix_user_sessions_consumed_hashes ON user_sessions USING GIN(consumed_refresh_token_hashes);

CREATE TABLE IF NOT EXISTS user_role_scopes (
    scope_assignment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    role_id UUID NOT NULL,
    scope_type VARCHAR(20) NOT NULL,
    scope_id UUID,
    granted_by UUID REFERENCES users(user_id) ON DELETE RESTRICT,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    CONSTRAINT fk_user_role_scope_role_grant FOREIGN KEY (user_id, role_id) REFERENCES user_roles(user_id, role_id) ON DELETE CASCADE,
    CONSTRAINT ck_user_role_scope_type CHECK (scope_type IN ('SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL')),
    CONSTRAINT ck_user_role_scope_shape CHECK (
        (scope_type = 'BRANCH' AND scope_id IS NOT NULL AND granted_by IS NOT NULL)
        OR (scope_type IN ('SELF', 'ASSIGNED', 'GLOBAL') AND scope_id IS NULL)
    ),
    CONSTRAINT ck_user_role_scope_expiry CHECK (expires_at IS NULL OR expires_at > granted_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_role_scope_without_id ON user_role_scopes(user_id, role_id, scope_type) WHERE scope_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_role_scope_with_id ON user_role_scopes(user_id, role_id, scope_type, scope_id) WHERE scope_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_user_role_scopes_user_role ON user_role_scopes(user_id, role_id);
CREATE INDEX IF NOT EXISTS ix_user_role_scopes_scope ON user_role_scopes(scope_type, scope_id) WHERE scope_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_user_roles_role_id ON user_roles(role_id);
CREATE INDEX IF NOT EXISTS ix_role_permissions_permission_id ON role_permissions(permission_id);

CREATE TABLE IF NOT EXISTS identity_audit_logs (
    audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    target_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    action_code VARCHAR(100) NOT NULL,
    outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE')),
    ip_address INET,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_identity_audit_actor_time ON identity_audit_logs(actor_user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS ix_identity_audit_target_time ON identity_audit_logs(target_user_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS idempotency_records (
    idempotency_record_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    principal_key VARCHAR(200) NOT NULL,
    operation_scope VARCHAR(180) NOT NULL,
    idempotency_key VARCHAR(120) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    state VARCHAR(16) NOT NULL DEFAULT 'IN_PROGRESS',
    response_status SMALLINT,
    response_body_encrypted BYTEA,
    response_key_version VARCHAR(80),
    resource_type VARCHAR(80),
    resource_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '48 hours'),
    completed_at TIMESTAMPTZ,
    CONSTRAINT uq_idempotency_principal_operation_key UNIQUE (principal_key, operation_scope, idempotency_key),
    CONSTRAINT ck_idempotency_state CHECK (state IN ('IN_PROGRESS', 'COMPLETED')),
    CONSTRAINT ck_idempotency_expiry CHECK (expires_at > created_at),
    CONSTRAINT ck_idempotency_completion CHECK ((state='IN_PROGRESS' AND completed_at IS NULL) OR (state='COMPLETED' AND response_status IS NOT NULL AND completed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_idempotency_records_expires_at ON idempotency_records(expires_at);
COMMIT;
