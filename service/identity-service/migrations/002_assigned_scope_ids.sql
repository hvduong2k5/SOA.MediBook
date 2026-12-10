-- Associate ASSIGNED grants with Provider-owned doctor IDs so Identity can publish usable authorization grants.
ALTER TABLE user_role_scopes DROP CONSTRAINT IF EXISTS ck_user_role_scope_shape;
ALTER TABLE user_role_scopes ADD CONSTRAINT ck_user_role_scope_shape CHECK (
    (scope_type IN ('BRANCH', 'ASSIGNED') AND scope_id IS NOT NULL AND granted_by IS NOT NULL)
    OR (scope_type = 'ASSIGNED' AND scope_id IS NULL)
    OR (scope_type IN ('SELF', 'GLOBAL') AND scope_id IS NULL)
);
