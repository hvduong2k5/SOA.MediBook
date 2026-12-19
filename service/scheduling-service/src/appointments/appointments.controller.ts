import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { ReasonDto } from '../reservations/reservations.dto';
import { CreateAppointmentDto, HistoryQueryDto, ListAppointmentsQueryDto, RescheduleAppointmentDto } from './appointments.dto';
import { AppointmentsService } from './appointments.service';

/**
 * Appointment operations of issue #29, plus confirmAppointment (F039).
 */
@Controller('api/v1/appointments')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  @RequirePermissions('ANY', 'appointment.read.self', 'appointment.read.assigned', 'appointment.read.all')
  async listAppointments(@Req() req: AuthenticatedRequest, @Query() query: ListAppointmentsQueryDto) {
    return { ...(await this.appointments.list(req.principal!, query)), requestId: req.traceId };
  }

  @Post()
  @HttpCode(201)
  @RequirePermissions('ANY', 'appointment.create.self', 'appointment.create.on_behalf')
  async createAppointment(
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateAppointmentDto,
  ) {
    const result = await this.appointments.create(req.principal!, key, dto);
    return { data: result.data, requestId: req.traceId };
  }

  @Get(':appointmentId')
  @RequirePermissions('ANY', 'appointment.read.self', 'appointment.read.assigned', 'appointment.read.all')
  async getAppointment(@Req() req: AuthenticatedRequest, @Param('appointmentId', ParseUUIDPipe) id: string) {
    return { data: await this.appointments.get(req.principal!, id), requestId: req.traceId };
  }

  @Post(':appointmentId/reschedule')
  @HttpCode(200)
  @RequirePermissions('ANY', 'appointment.update.self', 'appointment.manage')
  async rescheduleAppointment(
    @Req() req: AuthenticatedRequest,
    @Param('appointmentId', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleAppointmentDto,
  ) {
    return { data: await this.appointments.reschedule(req.principal!, id, dto), requestId: req.traceId };
  }

  @Post(':appointmentId/cancel')
  @HttpCode(200)
  @RequirePermissions('ANY', 'appointment.cancel.self', 'appointment.manage')
  async cancelAppointment(
    @Req() req: AuthenticatedRequest,
    @Param('appointmentId', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return { data: await this.appointments.cancel(req.principal!, id, dto.reason), requestId: req.traceId };
  }

  @Post(':appointmentId/confirm')
  @HttpCode(200)
  @RequirePermissions('ALL', 'appointment.manage')
  async confirmAppointment(@Req() req: AuthenticatedRequest, @Param('appointmentId', ParseUUIDPipe) id: string) {
    return { data: await this.appointments.confirm(req.principal!, id), requestId: req.traceId };
  }

  @Get(':appointmentId/history')
  @RequirePermissions('ANY', 'appointment.read.self', 'appointment.read.assigned', 'scheduling.audit.read')
  async listAppointmentHistory(
    @Req() req: AuthenticatedRequest,
    @Param('appointmentId', ParseUUIDPipe) id: string,
    @Query() query: HistoryQueryDto,
  ) {
    return { ...(await this.appointments.history(req.principal!, id, query)), requestId: req.traceId };
  }
}
