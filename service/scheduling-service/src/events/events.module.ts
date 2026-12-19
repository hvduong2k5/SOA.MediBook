import { Global, Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { DoctorScheduleConsumer } from './doctor-schedule.consumer';
import { OutboxPublisher } from './outbox.publisher';
import { OutboxService } from './outbox.service';
import { ScheduleSyncService } from './schedule-sync.service';

/** Transactional outbox + publisher, and the Provider schedule consumer (#32). */
@Global()
@Module({
  imports: [AdminModule],
  providers: [OutboxService, OutboxPublisher, ScheduleSyncService, DoctorScheduleConsumer],
  exports: [OutboxService, ScheduleSyncService],
})
export class EventsModule {}
