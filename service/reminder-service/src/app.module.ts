import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { reminderEntities } from './database/entities';
import { typeOrmOptions } from './database/typeorm.options';
import { NotificationsModule } from './notifications/notifications.module';
import { ReminderEventsModule } from './reminder-events/reminder-events.module';
import { RealtimeModule } from './realtime/realtime.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({ ...typeOrmOptions, entities: reminderEntities }),
    NotificationsModule,
    ReminderEventsModule,
    RealtimeModule,
  ],
})
export class AppModule {}
