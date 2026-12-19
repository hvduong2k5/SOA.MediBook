-- Identity & Access Service bootstrap schema.
-- Database: identity_db. This service never owns patient, provider, appointment, or clinical records.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
    CREATE TYPE account_status AS ENUM ('PENDING', 'ACTIVE', 'LOCKED', 'DISABLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    CREATE TYPE session_status AS ENUM ('ACTIVE', 'REVOKED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE users (
    user_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username            VARCHAR(80) NOT NULL,
    email               VARCHAR(255),
    phone               VARCHAR(30),
    password_hash       TEXT NOT NULL,
    status              account_status NOT NULL DEFAULT 'PENDING',
    email_verified_at   TIMESTAMPTZ,
    phone_verified_at   TIMESTAMPTZ,
    last_login_at       TIMESTAMPTZ,
    password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_users_username UNIQUE (username),
    CONSTRAINT uq_users_email UNIQUE (email),
    CONSTRAINT uq_users_phone UNIQUE (phone),
    CONSTRAINT ck_users_contact CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX ix_users_status ON users(status);

-- Consumer owns the patient record; Identity stores only its external resource ID for SELF-scoped JWTs.
CREATE TABLE user_patient_profiles (
    user_id UUID PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    patient_id UUID NOT NULL UNIQUE,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE roles (
    role_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    role_code VARCHAR(50) NOT NULL,
    CONSTRAINT uq_roles_role_code UNIQUE (role_code),
    role_name VARCHAR(100) NOT NULL,
    description TEXT,
    is_system BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
    permission_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    permission_code VARCHAR(120) NOT NULL UNIQUE,
    permission_name VARCHAR(150) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    role_id UUID NOT NULL REFERENCES roles(role_id) ON DELETE CASCADE,
    granted_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, role_id)
);
CREATE INDEX ix_user_roles_role_id ON user_roles(role_id);

CREATE TABLE user_role_scopes (
    scope_assignment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    role_id UUID NOT NULL,
    scope_type VARCHAR(20) NOT NULL,
    scope_id UUID,
    granted_by UUID REFERENCES users(user_id) ON DELETE RESTRICT,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    CONSTRAINT fk_user_role_scope_role_grant
        FOREIGN KEY (user_id, role_id) REFERENCES user_roles(user_id, role_id) ON DELETE CASCADE,
    CONSTRAINT ck_user_role_scope_type CHECK (scope_type IN ('SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL')),
    CONSTRAINT ck_user_role_scope_shape CHECK (
        (scope_type IN ('BRANCH', 'ASSIGNED') AND scope_id IS NOT NULL AND granted_by IS NOT NULL)
        OR (scope_type = 'ASSIGNED' AND scope_id IS NULL)
        OR (scope_type = 'ASSIGNED' AND scope_id IS NULL)
        OR (scope_type IN ('SELF', 'GLOBAL') AND scope_id IS NULL)
    ),
    CONSTRAINT ck_user_role_scope_expiry CHECK (expires_at IS NULL OR expires_at > granted_at)
);
CREATE UNIQUE INDEX uq_user_role_scope_without_id
    ON user_role_scopes(user_id, role_id, scope_type) WHERE scope_id IS NULL;
CREATE UNIQUE INDEX uq_user_role_scope_with_id
    ON user_role_scopes(user_id, role_id, scope_type, scope_id) WHERE scope_id IS NOT NULL;
CREATE INDEX ix_user_role_scopes_user_role ON user_role_scopes(user_id, role_id);
CREATE INDEX ix_user_role_scopes_scope ON user_role_scopes(scope_type, scope_id) WHERE scope_id IS NOT NULL;

CREATE TABLE role_permissions (
    role_id UUID NOT NULL REFERENCES roles(role_id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES permissions(permission_id) ON DELETE CASCADE,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (role_id, permission_id)
);
CREATE INDEX ix_role_permissions_permission_id ON role_permissions(permission_id);

CREATE TABLE user_sessions (
    session_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    refresh_token_hash TEXT NOT NULL UNIQUE,
    consumed_refresh_token_hashes TEXT[] NOT NULL DEFAULT '{}',
    status session_status NOT NULL DEFAULT 'ACTIVE',
    ip_address INET,
    user_agent TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_session_expiry CHECK (expires_at > created_at),
    CONSTRAINT ck_session_revocation CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL)
);
CREATE INDEX ix_user_sessions_user_status ON user_sessions(user_id, status);
CREATE INDEX ix_user_sessions_expires_at ON user_sessions(expires_at);
CREATE INDEX ix_user_sessions_consumed_hashes ON user_sessions USING GIN(consumed_refresh_token_hashes);

CREATE TABLE password_reset_tokens (
    reset_token_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_reset_expiry CHECK (expires_at > created_at)
);
CREATE INDEX ix_password_reset_tokens_user_id ON password_reset_tokens(user_id);

CREATE TABLE identity_audit_logs (
    audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    target_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    action_code VARCHAR(100) NOT NULL,
    outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE')),
    ip_address INET,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_identity_audit_actor_time ON identity_audit_logs(actor_user_id, occurred_at DESC);
CREATE INDEX ix_identity_audit_target_time ON identity_audit_logs(target_user_id, occurred_at DESC);

CREATE TABLE idempotency_records (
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
    CONSTRAINT uq_idempotency_principal_operation_key
        UNIQUE (principal_key, operation_scope, idempotency_key),
    CONSTRAINT ck_idempotency_state CHECK (state IN ('IN_PROGRESS', 'COMPLETED')),
    CONSTRAINT ck_idempotency_expiry CHECK (expires_at > created_at),
    CONSTRAINT ck_idempotency_completion CHECK (
        (state = 'IN_PROGRESS' AND completed_at IS NULL)
        OR (state = 'COMPLETED' AND response_status IS NOT NULL AND completed_at IS NOT NULL)
    )
);
CREATE INDEX ix_idempotency_records_expires_at ON idempotency_records(expires_at);
