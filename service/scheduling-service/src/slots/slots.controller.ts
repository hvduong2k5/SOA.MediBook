import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { ScheduleSyncService } from '../events/schedule-sync.service';
import { AvailabilityQueryDto, ChangeSlotStatusDto, ListSlotsQueryDto, SyncSlotsDto } from './slots.dto';
import { SlotsService } from './slots.service';

/**
 * Slot operations of issue #28. Reads are PUBLIC (rate-limited per IP).
 * syncSlotsFromProviderSchedule (#32) re-applies the Provider schedules copied from schedule events.
 */
@Controller('api/v1/slots')
export class SlotsController {
  constructor(
    private readonly slots: SlotsService,
    private readonly scheduleSync: ScheduleSyncService,
  ) {}

  @Post('sync-from-provider-schedule')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
  @RequirePermissions('ALL', 'slot.manage')
  async syncSlotsFromProviderSchedule(@Req() req: AuthenticatedRequest, @Body() dto: SyncSlotsDto) {
    return { data: await this.scheduleSync.syncRange(req.principal!, dto), requestId: req.traceId };
  }

  @Get('availability')
  @UseGuards(RateLimitGuard)
  async getSlotAvailability(@Req() req: AuthenticatedRequest, @Query() query: AvailabilityQueryDto) {
    return { ...(await this.slots.availability(query)), requestId: req.traceId };
  }

  @Get()
  @UseGuards(RateLimitGuard)
  async listSlots(@Req() req: AuthenticatedRequest, @Query() query: ListSlotsQueryDto) {
    return { ...(await this.slots.list(query)), requestId: req.traceId };
  }

  @Get(':slotId')
  @UseGuards(RateLimitGuard)
  async getSlot(@Req() req: AuthenticatedRequest, @Param('slotId', ParseUUIDPipe) slotId: string) {
    return { data: await this.slots.get(slotId), requestId: req.traceId };
  }

  @Patch(':slotId/status')
  @UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
  @RequirePermissions('ALL', 'slot.manage')
  async changeSlotStatus(
    @Req() req: AuthenticatedRequest,
    @Param('slotId', ParseUUIDPipe) slotId: string,
    @Body() dto: ChangeSlotStatusDto,
  ) {
    return { data: await this.slots.changeStatus(req.principal!, slotId, dto), requestId: req.traceId };
  }
}
