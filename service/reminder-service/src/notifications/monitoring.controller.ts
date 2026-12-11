import { Controller, Get, Inject, Param, ParseUUIDPipe, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import { DeliveryLogQueryDto, NotificationAuditQueryDto, ReminderAttemptQueryDto, ReminderJobQueryDto } from './monitoring.dto';
import { MonitoringService } from './monitoring.service';

@Controller('admin/reminder/jobs')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('reminder.monitor.read')
export class ReminderJobsController {
  constructor(@Inject(MonitoringService) private readonly monitoring: MonitoringService) {}

  @Get()
  list(@Query() query: ReminderJobQueryDto, @Req() request: Request) {
    return this.monitoring.listReminderJobs(query, requestId(request));
  }

  @Get(':jobId/attempts')
  attempts(@Param('jobId', ParseUUIDPipe) jobId: string, @Query() query: ReminderAttemptQueryDto, @Req() request: Request) {
    return this.monitoring.listAttempts(jobId, query, requestId(request));
  }
}

@Controller('admin/notification-delivery-logs')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('reminder.monitor.read')
export class NotificationDeliveryLogsController {
  constructor(@Inject(MonitoringService) private readonly monitoring: MonitoringService) {}

  @Get()
  list(@Query() query: DeliveryLogQueryDto, @Req() request: Request) {
    return this.monitoring.listDeliveryLogs(query, requestId(request));
  }
}

@Controller('admin/notification-audit-logs')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('notification.audit.read')
export class NotificationAuditLogsController {
  constructor(@Inject(MonitoringService) private readonly monitoring: MonitoringService) {}

  @Get()
  list(@Query() query: NotificationAuditQueryDto, @Req() request: Request) {
    return this.monitoring.listAuditLogs(query, requestId(request));
  }
}

function requestId(request: Request): string {
  const traceId = request.header('x-correlation-id') ?? request.header('x-request-id');
  return traceId && traceId.length <= 128 && !/[\r\n]/.test(traceId) ? traceId : 'unavailable';
}
