import { SetMetadata } from '@nestjs/common';
import { REQUIRED_PERMISSION } from './auth.types';

export const RequirePermission = (permission: string) => SetMetadata(REQUIRED_PERMISSION, permission);
