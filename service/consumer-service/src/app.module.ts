import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PatientRegistrationController } from './patient-registration.controller';
import { PatientRegistrationService } from './patient-registration.service';
import { CONSUMER_DB } from './tokens';
import { Pool } from 'pg';
import { PatientProfileOutboxPublisher } from './patient-profile-outbox.publisher';
import { PatientAccountController } from './patient-account.controller';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [PatientRegistrationController, PatientAccountController],
  providers: [
    { provide: CONSUMER_DB, useFactory: () => new Pool({ connectionString: process.env.CONSUMER_DB_URL }) },
    PatientRegistrationService,
    PatientProfileOutboxPublisher,
  ],
})
export class AppModule {}
