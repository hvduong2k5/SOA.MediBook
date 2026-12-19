import { Global, Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';
import { JwksKeysService } from './jwks-keys.service';

@Global()
@Module({
  providers: [IdempotencyService, JwksKeysService],
  exports: [IdempotencyService, JwksKeysService],
})
export class CommonModule {}
