import { Module } from '@nestjs/common';
import { JwtKeyService } from './jwt-key.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';
import { AuthController, InternalAuthController, JwksController } from './auth.controller';
import { AuthService } from './auth.service';
import { Pool } from 'pg';
import { IDENTITY_DB } from './auth.types';
import { PatientProfileEventsConsumer } from './patient-profile-events.consumer';

@Module({
  controllers: [AuthController, InternalAuthController, JwksController],
  providers: [
    { provide: IDENTITY_DB, useFactory: () => new Pool({ connectionString: process.env.IDENTITY_DB_URL }) },
    JwtKeyService, JwtAuthGuard, PermissionsGuard, AuthService, PatientProfileEventsConsumer,
  ],
  exports: [JwtKeyService],
})
export class AuthModule {}
