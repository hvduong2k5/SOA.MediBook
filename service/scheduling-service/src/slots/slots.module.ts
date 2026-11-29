import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { SlotsController } from './slots.controller';
import { SlotsService } from './slots.service';

@Module({
  imports: [AdminModule],
  controllers: [SlotsController],
  providers: [SlotsService],
})
export class SlotsModule {}
