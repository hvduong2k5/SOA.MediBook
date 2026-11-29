export interface Principal {
  userId: string;
  permissions: string[];
  dataScopes: string[];
}

export const REQUIRED_PERMISSION = 'required-permission';
