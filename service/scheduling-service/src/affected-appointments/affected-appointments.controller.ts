import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { ListAffectedQueryDto } from './affected-appointments.dto';
import { AffectedAppointmentsService } from './affected-appointments.service';

/** Issue #120: the branch desk's list of appointments affected by a doctor schedule change. */
@Controller('api/v1/affected-appointments')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class AffectedAppointmentsController {
  constructor(private readonly affected: AffectedAppointmentsService) {}

  @Get()
  @RequirePermissions('ALL', 'appointment.read.all')
  async listScheduleAffectedAppointments(@Req() req: AuthenticatedRequest, @Query() query: ListAffectedQueryDto) {
    return { ...(await this.affected.list(req.principal!, query)), requestId: req.traceId };
  }

  @Post(':affectedId/resolve')
  @HttpCode(200)
  @RequirePermissions('ALL', 'appointment.manage')
  async resolveScheduleAffectedAppointment(
    @Req() req: AuthenticatedRequest,
    @Param('affectedId', ParseUUIDPipe) id: string,
  ) {
    return { data: await this.affected.resolve(req.principal!, id), requestId: req.traceId };
  }
}
