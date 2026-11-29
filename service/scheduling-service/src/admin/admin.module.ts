import { Module } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AdminController } from './admin.controller';
import { AuditLogsService } from './audit-logs.service';
import { PoliciesService } from './policies.service';

@Module({
  controllers: [AdminController],
  providers: [DatabaseService, PoliciesService, AuditLogsService],
})
export class AdminModule {}
