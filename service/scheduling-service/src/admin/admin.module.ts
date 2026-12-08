import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AuditLogsService } from './audit-logs.service';
import { PoliciesService } from './policies.service';

@Module({
  controllers: [AdminController],
  providers: [PoliciesService, AuditLogsService],
  exports: [AuditLogsService],
})
export class AdminModule {}
