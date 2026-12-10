import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

const JOB_STATUSES = ['PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'CANCELLED', 'FAILED'] as const;
const DELIVERY_STATUSES = ['PENDING', 'SENT', 'FAILED'] as const;

abstract class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) page = 0;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class ReminderJobQueryDto extends PageQuery {
  @IsOptional() @IsIn(JOB_STATUSES) status?: typeof JOB_STATUSES[number];
  @IsOptional() @IsDateString({ strict: true }) scheduledFrom?: string;
  @IsOptional() @IsDateString({ strict: true }) scheduledTo?: string;
  @IsOptional() @IsUUID() appointmentId?: string;
}

export class ReminderAttemptQueryDto extends PageQuery {}

export class DeliveryLogQueryDto extends PageQuery {
  @IsOptional() @IsIn(DELIVERY_STATUSES) status?: typeof DELIVERY_STATUSES[number];
  @IsOptional() @IsString() @MaxLength(50) channelCode?: string;
  @IsOptional() @IsDateString({ strict: true }) attemptedFrom?: string;
  @IsOptional() @IsDateString({ strict: true }) attemptedTo?: string;
  @IsOptional() @IsUUID() appointmentId?: string;
}

export class NotificationAuditQueryDto extends PageQuery {
  @IsOptional() @IsString() @MaxLength(100) actionCode?: string;
  @IsOptional() @IsString() @MaxLength(80) entityType?: string;
  @IsOptional() @IsUUID() actorUserId?: string;
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}
