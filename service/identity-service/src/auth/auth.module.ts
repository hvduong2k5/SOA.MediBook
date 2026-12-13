import { Module } from '@nestjs/common';
import { JwtKeyService } from './jwt-key.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';
import { AuthController, InternalAuthController, InternalUsersController, JwksController } from './auth.controller';
import { AuthService } from './auth.service';
import {
  AdminDataScopesController, AdminIdentityAuditController, AdminPermissionsController, AdminRolesController,
  AdminSessionsController, AdminUserSessionsController, AdminUsersController,
} from './admin.controller';
import { AdminService } from './admin.service';
import { Pool } from 'pg';
import { IDENTITY_DB } from './auth.types';

@Module({
  controllers: [AuthController, InternalAuthController, InternalUsersController, JwksController, AdminUsersController, AdminRolesController,
    AdminPermissionsController, AdminDataScopesController, AdminUserSessionsController, AdminSessionsController, AdminIdentityAuditController],
  providers: [
    { provide: IDENTITY_DB, useFactory: () => new Pool({ connectionString: process.env.IDENTITY_DB_URL }) },
    JwtKeyService, JwtAuthGuard, PermissionsGuard, AuthService, AdminService,
  ],
  exports: [IDENTITY_DB, JwtKeyService],
})
export class AuthModule {}
