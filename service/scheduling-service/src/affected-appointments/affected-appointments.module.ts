import { Module } from '@nestjs/common';
import { AffectedAppointmentsController } from './affected-appointments.controller';
import { AffectedAppointmentsService } from './affected-appointments.service';

@Module({
  controllers: [AffectedAppointmentsController],
  providers: [AffectedAppointmentsService],
})
export class AffectedAppointmentsModule {}
