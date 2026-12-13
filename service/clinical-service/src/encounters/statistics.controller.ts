import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { CompletedByDoctorQueryDto } from './encounters.dto';
import { EncountersService } from './encounters.service';

@Controller('api/v1/statistics/clinical')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class StatisticsController {
  constructor(private readonly encountersService: EncountersService) {}

  @Get('completed-by-doctor')
  @RequirePermissions('ALL', 'encounter.statistics.read')
  async getCompletedEncountersByDoctor(
    @Req() req: AuthenticatedRequest,
    @Query() query: CompletedByDoctorQueryDto,
  ) {
    const data = await this.encountersService.completedByDoctor(req.principal!, query);
    return { data, requestId: req.traceId };
  }
}
