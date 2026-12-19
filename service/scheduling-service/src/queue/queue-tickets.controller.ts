import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { ReasonDto } from '../reservations/reservations.dto';
import {
  CallNextDto,
  DispatchDto,
  ListMyQueueTicketsQueryDto,
  ListQueueAssignmentsQueryDto,
  ListQueueEventsQueryDto,
  ListQueueTicketsQueryDto,
  ListQueueTransfersQueryDto,
  ReprioritizeDto,
  TransferDto,
} from './queue.dto';
import { QueueLifecycleService } from './queue-lifecycle.service';
import { QueueReadService } from './queue-read.service';

const ID = 'queueTicketId';

/** Queue ticket reads and lifecycle of issue #30. Static routes (me, call-next) come before :queueTicketId. */
@Controller('api/v1/queue-tickets')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class QueueTicketsController {
  constructor(
    private readonly reads: QueueReadService,
    private readonly lifecycle: QueueLifecycleService,
  ) {}

  @Get()
  @RequirePermissions('ANY', 'queue.read.assigned', 'queue.read.all')
  async listQueueTickets(@Req() req: AuthenticatedRequest, @Query() query: ListQueueTicketsQueryDto) {
    return {
      ...(await this.reads.list(req.principal!, query)),
      requestId: req.traceId,
    };
  }

  @Get('me')
  @RequirePermissions('ALL', 'queue.read.self')
  async listMyQueueTickets(@Req() req: AuthenticatedRequest, @Query() query: ListMyQueueTicketsQueryDto) {
    return {
      ...(await this.reads.listMine(req.principal!, query)),
      requestId: req.traceId,
    };
  }

  @Post('call-next')
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.call')
  async callNextQueueTicket(@Req() req: AuthenticatedRequest, @Body() dto: CallNextDto) {
    return {
      data: await this.lifecycle.callNext(req.principal!, dto),
      requestId: req.traceId,
    };
  }

  @Get(`:${ID}`)
  @RequirePermissions('ANY', 'queue.read.self', 'queue.read.assigned', 'queue.read.all')
  async getQueueTicket(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string) {
    return {
      data: await this.reads.get(req.principal!, id),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/call`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.call')
  async callQueueTicket(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string) {
    return {
      data: await this.lifecycle.call(req.principal!, id),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/start`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.start')
  async startQueueTicket(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string) {
    return {
      data: await this.lifecycle.start(req.principal!, id),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/complete`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.complete')
  async completeQueueTicket(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string) {
    return {
      data: await this.lifecycle.complete(req.principal!, id),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/mark-late`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.reprioritize')
  async markQueueTicketLate(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return {
      data: await this.lifecycle.markLate(req.principal!, id, dto.reason),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/mark-no-show`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.reprioritize')
  async markQueueTicketNoShow(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return {
      data: await this.lifecycle.markNoShow(req.principal!, id, dto.reason),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/dispatch`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.dispatch')
  async dispatchQueueTicket(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string, @Body() dto: DispatchDto) {
    return {
      data: await this.lifecycle.dispatch(req.principal!, id, dto),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/transfer`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.transfer')
  async transferQueueTicket(@Req() req: AuthenticatedRequest, @Param(ID, ParseUUIDPipe) id: string, @Body() dto: TransferDto) {
    return {
      data: await this.lifecycle.transfer(req.principal!, id, dto),
      requestId: req.traceId,
    };
  }

  @Post(`:${ID}/reprioritize`)
  @HttpCode(200)
  @RequirePermissions('ALL', 'queue.reprioritize')
  async reprioritizeQueueTicket(
    @Req() req: AuthenticatedRequest,
    @Param(ID, ParseUUIDPipe) id: string,
    @Body() dto: ReprioritizeDto,
  ) {
    return {
      data: await this.lifecycle.reprioritize(req.principal!, id, dto),
      requestId: req.traceId,
    };
  }

  @Get(`:${ID}/events`)
  @RequirePermissions('ANY', 'scheduling.audit.read', 'queue.read.assigned', 'queue.read.all')
  async listQueueEvents(
    @Req() req: AuthenticatedRequest,
    @Param(ID, ParseUUIDPipe) id: string,
    @Query() query: ListQueueEventsQueryDto,
  ) {
    return {
      ...(await this.reads.events(req.principal!, id, query)),
      requestId: req.traceId,
    };
  }

  @Get(`:${ID}/assignments`)
  @RequirePermissions('ANY', 'scheduling.audit.read', 'queue.read.assigned', 'queue.read.all')
  async listQueueAssignments(
    @Req() req: AuthenticatedRequest,
    @Param(ID, ParseUUIDPipe) id: string,
    @Query() query: ListQueueAssignmentsQueryDto,
  ) {
    return {
      ...(await this.reads.assignments(req.principal!, id, query)),
      requestId: req.traceId,
    };
  }
}

@Controller('api/v1/queue-transfer-histories')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class QueueTransfersController {
  constructor(private readonly reads: QueueReadService) {}

  @Get()
  @RequirePermissions('ANY', 'scheduling.audit.read', 'queue.read.all')
  async listQueueTransfers(@Req() req: AuthenticatedRequest, @Query() query: ListQueueTransfersQueryDto) {
    return {
      ...(await this.reads.transfers(req.principal!, query)),
      requestId: req.traceId,
    };
  }
}
