import { Body, Controller, Get, Headers, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { CheckInsService } from './check-ins.service';
import { CheckInDto, CreateWalkInDto, ListCheckInsQueryDto } from './queue.dto';
import { QueueReadService } from './queue-read.service';

/** Check-in and walk-in intake of issue #30. */
@Controller('api/v1')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class CheckInsController {
  constructor(
    private readonly checkIns: CheckInsService,
    private readonly reads: QueueReadService,
  ) {}

  @Get('check-ins')
  @RequirePermissions('ANY', 'queue.read.assigned', 'queue.read.all')
  async listCheckIns(@Req() req: AuthenticatedRequest, @Query() query: ListCheckInsQueryDto) {
    return {
      ...(await this.reads.listCheckIns(req.principal!, query)),
      requestId: req.traceId,
    };
  }

  @Post('check-ins')
  @HttpCode(201)
  @RequirePermissions('ALL', 'queue.checkin')
  async checkInPatient(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CheckInDto,
  ) {
    const result = await this.checkIns.checkIn(req.principal!, key, dto);
    return { data: result.data, requestId: req.traceId };
  }

  @Post('walk-ins')
  @HttpCode(201)
  @RequirePermissions('ALL', 'queue.walkin.create')
  async createWalkInTicket(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateWalkInDto,
  ) {
    const result = await this.checkIns.createWalkIn(req.principal!, key, dto);
    return { data: result.data, requestId: req.traceId };
  }
}
