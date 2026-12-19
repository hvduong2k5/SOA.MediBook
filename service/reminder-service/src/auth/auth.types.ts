export interface Principal {
  userId: string;
  permissions: string[];
  dataScopes: string[];
  patientId?: string;
  doctorId?: string;
  branchIds: string[];
  grants?: Array<{ permission: string; scope: string; branchIds?: string[]; doctorIds?: string[] }>;
  expiresAt: number;
}

export const REQUIRED_PERMISSION = 'required-permission';
