export interface Principal {
  userId: string;
  permissions: string[];
  dataScopes: string[];
  patientId?: string;
  doctorId?: string;
  branchIds: string[];
  expiresAt: number;
}

export const REQUIRED_PERMISSION = 'required-permission';
