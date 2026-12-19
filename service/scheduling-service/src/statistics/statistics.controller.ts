import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { StatisticsService } from './statistics.service';
import { DailyStatisticsQueryDto, NoShowStatisticsQueryDto, QueueWaitTimeQueryDto } from './statistics.dto';

@Controller('api/v1/statistics')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class StatisticsController {
  constructor(private readonly statistics: StatisticsService) {}

  @Get('appointments/daily')
  @RequirePermissions('ALL', 'appointment.read.all')
  async getAppointmentDailyStatistics(
    @Req() req: AuthenticatedRequest,
    @Query() query: DailyStatisticsQueryDto,
  ) {
    return { ...(await this.statistics.appointmentDaily(req.principal!, query)), requestId: req.traceId };
  }

  @Get('queues/daily')
  @RequirePermissions('ALL', 'queue.statistics.read')
  async getQueueDailyStatistics(
    @Req() req: AuthenticatedRequest,
    @Query() query: DailyStatisticsQueryDto,
  ) {
    return { ...(await this.statistics.queueDaily(req.principal!, query)), requestId: req.traceId };
  }

  @Get('queues/no-shows')
  @RequirePermissions('ALL', 'queue.statistics.read')
  async getNoShowStatistics(
    @Req() req: AuthenticatedRequest,
    @Query() query: NoShowStatisticsQueryDto,
  ) {
    return { ...(await this.statistics.noShows(req.principal!, query)), requestId: req.traceId };
  }

  @Get('queues/wait-times')
  @RequirePermissions('ALL', 'queue.statistics.read')
  async getQueueWaitTimeStatistics(
    @Req() req: AuthenticatedRequest,
    @Query() query: QueueWaitTimeQueryDto,
  ) {
    return { data: await this.statistics.queueWaitTimes(req.principal!, query), requestId: req.traceId };
  }
}
