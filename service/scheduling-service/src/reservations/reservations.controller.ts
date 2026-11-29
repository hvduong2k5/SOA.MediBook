import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { CreateSlotReservationDto, ReasonDto } from './reservations.dto';
import { ReservationsService } from './reservations.service';

@Controller('api/v1/slot-reservations')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Post()
  @RequirePermissions('ANY', 'appointment.create.self', 'appointment.create.on_behalf')
  async createSlotReservation(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateSlotReservationDto,
  ) {
    const result = await this.reservations.create(req.principal!, key, dto);
    res.status(result.status);
    return { data: result.data, requestId: req.traceId };
  }

  @Get(':reservationId')
  @RequirePermissions('ANY', 'appointment.read.self', 'appointment.read.assigned', 'appointment.read.all')
  async getSlotReservation(@Req() req: AuthenticatedRequest, @Param('reservationId', ParseUUIDPipe) id: string) {
    return { data: await this.reservations.get(req.principal!, id), requestId: req.traceId };
  }

  @Post(':reservationId/release')
  @HttpCode(200)
  @RequirePermissions('ANY', 'appointment.update.self', 'appointment.manage')
  async releaseSlotReservation(
    @Req() req: AuthenticatedRequest,
    @Param('reservationId', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return { data: await this.reservations.release(req.principal!, id, dto.reason), requestId: req.traceId };
  }

  @Post(':reservationId/convert')
  @RequirePermissions('ANY', 'appointment.create.self', 'appointment.create.on_behalf')
  async convertSlotReservation(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') key: string | undefined,
    @Param('reservationId', ParseUUIDPipe) id: string,
  ) {
    const result = await this.reservations.convert(req.principal!, key, id);
    res.status(result.status);
    return { data: result.data, requestId: req.traceId };
  }
}
