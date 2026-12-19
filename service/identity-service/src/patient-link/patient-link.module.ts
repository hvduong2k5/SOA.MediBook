import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PatientLinkRepository } from './patient-link.repository';
import { PatientProfileEventsConsumer } from './patient-profile-events.consumer';

@Module({
  imports: [AuthModule],
  providers: [PatientLinkRepository, PatientProfileEventsConsumer],
})
export class PatientLinkModule {}
