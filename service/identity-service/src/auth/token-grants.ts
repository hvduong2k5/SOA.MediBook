export interface ScopedTokenGrant {
  permission: string;
  scope: string;
  branchIds?: string[];
  doctorIds?: string[];
}

export interface TokenGrantSet {
  roles: string[];
  permissions: string[];
  dataScopes: string[];
  scopedGrants: ScopedTokenGrant[];
}

/** Remove patient SELF access until the Consumer-owned profile link is projected locally. */
export function restrictUnlinkedPatientGrants<T extends TokenGrantSet>(grants: T, patientId?: string): T {
  const hasSelfPatientGrant = grants.roles.includes('PATIENT') && grants.scopedGrants.some((grant) => grant.scope === 'SELF');
  if (!hasSelfPatientGrant || patientId) return grants;

  const scopedGrants = grants.scopedGrants.filter((grant) => grant.scope !== 'SELF');
  const selfPermissions = new Set(grants.scopedGrants
    .filter((grant) => grant.scope === 'SELF')
    .map((grant) => grant.permission));
  const otherScopedPermissions = new Set(scopedGrants.map((grant) => grant.permission));

  return {
    ...grants,
    permissions: grants.permissions.filter((permission) =>
      !selfPermissions.has(permission) || otherScopedPermissions.has(permission)),
    dataScopes: grants.dataScopes.filter((scope) => scope !== 'SELF' || scopedGrants.some((grant) => grant.scope === 'SELF')),
    scopedGrants,
  };
}
