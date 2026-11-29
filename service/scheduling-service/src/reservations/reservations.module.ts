import { Module } from '@nestjs/common';
import { ReservationExpiryJob } from './reservation-expiry.job';
import { ReservationsController } from './reservations.controller';
import { ReservationsService } from './reservations.service';

@Module({
  controllers: [ReservationsController],
  providers: [ReservationsService, ReservationExpiryJob],
})
export class ReservationsModule {}
