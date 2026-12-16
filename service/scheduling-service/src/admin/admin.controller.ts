import { Body, Controller, Get, Put, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../common/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../common/permissions.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { ListAuditLogsQueryDto, UpdateBookingPolicyDto, UpdateQueuePolicyDto } from './admin.dto';
import { AuditLogsService } from './audit-logs.service';
import { PoliciesService } from './policies.service';

/** Admin operations of issue #31. Policies are GLOBAL scope; scheduling audit logs also allow BRANCH-scoped readers (filtered by branch_id). Statistics live in StatisticsController. */
@Controller('api/v1/admin')
@UseGuards(JwtAuthGuard, PermissionsGuard, RateLimitGuard)
export class AdminController {
  constructor(
    private readonly policies: PoliciesService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  @Get('booking-policy')
  @RequirePermissions('ALL', 'booking_policy.manage')
  async getBookingPolicy(@Req() req: AuthenticatedRequest) {
    return { data: await this.policies.getBookingPolicy(), requestId: req.traceId };
  }

  @Put('booking-policy')
  @RequirePermissions('ALL', 'booking_policy.manage')
  async updateBookingPolicy(@Req() req: AuthenticatedRequest, @Body() dto: UpdateBookingPolicyDto) {
    return { data: await this.policies.updateBookingPolicy(req.principal!, dto), requestId: req.traceId };
  }

  @Get('queue-policy')
  @RequirePermissions('ALL', 'queue.policy.manage')
  async getQueuePolicy(@Req() req: AuthenticatedRequest) {
    return { data: await this.policies.getQueuePolicy(), requestId: req.traceId };
  }

  @Put('queue-policy')
  @RequirePermissions('ALL', 'queue.policy.manage')
  async updateQueuePolicy(@Req() req: AuthenticatedRequest, @Body() dto: UpdateQueuePolicyDto) {
    return { data: await this.policies.updateQueuePolicy(req.principal!, dto), requestId: req.traceId };
  }

  @Get('scheduling-audit-logs')
  @RequirePermissions('ALL', 'scheduling.audit.read')
  async listSchedulingAuditLogs(@Req() req: AuthenticatedRequest, @Query() query: ListAuditLogsQueryDto) {
    return { ...(await this.auditLogs.list(req.principal!, query)), requestId: req.traceId };
  }
}
