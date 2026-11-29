import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { TraceIdMiddleware } from './common/trace-id.middleware';
import { ConfigModule } from './config.module';

@Module({
  imports: [ConfigModule, AdminModule],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TraceIdMiddleware).forRoutes('*');
  }
}
