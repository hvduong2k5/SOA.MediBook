import type { PoolClient } from 'pg';

export interface PatientGrants {
  roles: string[];
  scopedGrants: Array<{ scope: string }>;
}

export async function resolvePatientId(
  client: Pick<PoolClient, 'query'>,
  userId: string,
  grants: PatientGrants,
): Promise<string | undefined> {
  const isSelfPatient = grants.roles.includes('PATIENT') && grants.scopedGrants.some((grant) => grant.scope === 'SELF');
  if (!isSelfPatient) return undefined;
  const linked = await client.query<{ patient_id: string }>(
    'SELECT patient_id FROM user_patient_profiles WHERE user_id=$1', [userId],
  );
  return linked.rows[0]?.patient_id;
}
