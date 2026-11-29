import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';

/** One pg pool for the whole service. */
@Global()
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
