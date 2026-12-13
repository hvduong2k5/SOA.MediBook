import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AffectedAppointmentsModule } from './affected-appointments/affected-appointments.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { TraceIdMiddleware } from './common/trace-id.middleware';
import { CommonModule } from './common/common.module';
import { ConfigModule } from './config.module';
import { DatabaseModule } from './db/database.module';
import { EventsModule } from './events/events.module';
import { InternalModule } from './internal/internal.module';
import { QueueModule } from './queue/queue.module';
import { ReservationsModule } from './reservations/reservations.module';
import { SlotsModule } from './slots/slots.module';
import { StatisticsModule } from './statistics/statistics.module';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    CommonModule,
    EventsModule,
    AdminModule,
    SlotsModule,
    ReservationsModule,
    AppointmentsModule,
    AffectedAppointmentsModule,
    QueueModule,
    InternalModule,
    StatisticsModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TraceIdMiddleware).forRoutes('*');
  }
}
