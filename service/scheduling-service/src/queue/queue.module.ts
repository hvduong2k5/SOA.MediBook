import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { CheckInsController } from './check-ins.controller';
import { CheckInsService } from './check-ins.service';
import { DoctorStatusService } from './doctor-status.service';
import { DoctorsController } from './doctors.controller';
import { QueueLifecycleService } from './queue-lifecycle.service';
import { QueueReadService } from './queue-read.service';
import { QueueTicketsController, QueueTransfersController } from './queue-tickets.controller';

@Module({
  imports: [AdminModule],
  controllers: [CheckInsController, QueueTicketsController, QueueTransfersController, DoctorsController],
  providers: [CheckInsService, QueueReadService, QueueLifecycleService, DoctorStatusService],
})
export class QueueModule {}
