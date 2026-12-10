import { SetMetadata } from '@nestjs/common';
import { REQUIRED_PERMISSION } from './auth.types';

export const RequirePermission = (permission: string) => SetMetadata(REQUIRED_PERMISSION, permission);

export const RequirePermissions = (...permissions: string[]) => SetMetadata(REQUIRED_PERMISSION, permissions);
