export interface Principal {
  userId: string;
  sessionId: string;
  roles: string[];
  permissions: string[];
  dataScopes: string[];
  branchIds: string[];
  grants: Array<{ permission: string; scope: string; branchIds?: string[]; doctorIds?: string[] }>;
  expiresAt: number;
}

export const REQUIRED_PERMISSION = 'required-permission';
export const IDENTITY_DB = 'IDENTITY_DB';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: {
    userId: string;
    username: string;
    status: string;
    roles: string[];
    permissions: string[];
  };
}

export interface UserRecord {
  user_id: string;
  username: string;
  email: string | null;
  phone: string | null;
  password_hash: string;
  status: string;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
