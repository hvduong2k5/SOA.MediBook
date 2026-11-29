import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { RealtimeAccessGuard } from './realtime-access';
import { RealtimeBroker } from './realtime-broker';
import { RealtimeController } from './realtime.controller';
import { RealtimeStreamRegistry } from './realtime-stream.registry';

@Module({
  imports: [ConfigModule],
  controllers: [RealtimeController],
  providers: [RealtimeAccessGuard, RealtimeBroker, RealtimeStreamRegistry],
  exports: [RealtimeBroker],
})
export class RealtimeModule {}
