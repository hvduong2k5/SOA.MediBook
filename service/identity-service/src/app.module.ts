import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { PatientLinkModule } from './patient-link/patient-link.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), AuthModule, PatientLinkModule],
})
export class AppModule {}
