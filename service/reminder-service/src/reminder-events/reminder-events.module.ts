import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ReminderEventsConsumer } from './reminder-events.consumer';
import { ReminderEventHandler } from './reminder-event.handler';
import { ReminderWorker } from './reminder.worker';
import { RealtimeModule } from '../realtime/realtime.module';

@Module({ imports: [ConfigModule, RealtimeModule], providers: [ReminderEventsConsumer, ReminderEventHandler, ReminderWorker] })
export class ReminderEventsModule {}
