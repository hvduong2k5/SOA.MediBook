import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { DoctorStatusService } from './doctor-status.service';
import { SetDoctorStatusDto } from './queue.dto';

/** Doctor operational status of issue #30. */
@Controller('api/v1/doctors/:doctorId/operational-status')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class DoctorsController {
  constructor(private readonly status: DoctorStatusService) {}

  @Get()
  @RequirePermissions('ANY', 'queue.read.assigned', 'queue.read.all')
  async getDoctorOperationalStatus(@Req() req: AuthenticatedRequest, @Param('doctorId', ParseUUIDPipe) doctorId: string) {
    return {
      data: await this.status.get(req.principal!, doctorId),
      requestId: req.traceId,
    };
  }

  @Put()
  @RequirePermissions('ANY', 'doctor.status.manage.self', 'doctor.status.manage.all')
  async setDoctorOperationalStatus(
    @Req() req: AuthenticatedRequest,
    @Param('doctorId', ParseUUIDPipe) doctorId: string,
    @Body() dto: SetDoctorStatusDto,
  ) {
    return {
      data: await this.status.set(req.principal!, doctorId, dto),
      requestId: req.traceId,
    };
  }
}
