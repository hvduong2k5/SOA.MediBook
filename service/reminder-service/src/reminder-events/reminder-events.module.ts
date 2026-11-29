import { Module } from '@nestjs/common';
import { ReminderEventsConsumer } from './reminder-events.consumer';
import { ReminderEventHandler } from './reminder-event.handler';
import { ReminderWorker } from './reminder.worker';
import { RealtimeModule } from '../realtime/realtime.module';

@Module({ imports: [RealtimeModule], providers: [ReminderEventsConsumer, ReminderEventHandler, ReminderWorker] })
export class ReminderEventsModule {}
