import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { PatientCountStatisticsQueryDto } from './patients.dto';
import { PatientsService } from './patients.service';

@Controller('api/v1/statistics/patients')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class PatientsStatisticsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Get()
  @RequirePermissions('ALL', 'patient.statistics.read')
  async getPatientCountStatistics(
    @Req() req: AuthenticatedRequest,
    @Query() query: PatientCountStatisticsQueryDto,
  ) {
    const data = await this.patientsService.patientCountStatistics(req.principal!, query);
    return { data, requestId: req.traceId };
  }
}
