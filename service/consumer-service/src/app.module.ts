import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PatientRegistrationController } from './patient-registration.controller';
import { PatientRegistrationService } from './patient-registration.service';
import { CONSUMER_DB } from './tokens';
import { Pool } from 'pg';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [PatientRegistrationController],
  providers: [
    { provide: CONSUMER_DB, useFactory: () => new Pool({ connectionString: process.env.CONSUMER_DB_URL }) },
    PatientRegistrationService,
  ],
})
export class AppModule {}
