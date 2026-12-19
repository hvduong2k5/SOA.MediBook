import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  registerDecorator,
  ValidationArguments,
} from 'class-validator';

/** UpdateBookingPolicyRequest (contract). */
export class UpdateBookingPolicyDto {
  @IsInt() @Min(0) maxAdvanceBookingDays!: number;
  @IsInt() @Min(0) maxAdvanceCheckinDays!: number;
  @IsInt() @Min(0) minAdvanceBookingDays!: number;
  @IsInt() @Min(0) cancellationWindowMinutes!: number;
  @IsInt() @Min(0) noShowThresholdMinutes!: number;
  @IsBoolean() allowOnlineCancellation!: boolean;
  @IsBoolean() allowOnlineReschedule!: boolean;
  @IsInt() @Min(1) defaultSlotDurationMinutes!: number;
  @IsInt() @Min(1) defaultSlotCapacity!: number;
}

/** The decorated number must be strictly lower than the sibling property `other` (skipped if either is not a number). */
function IsLowerThan(other: string) {
  return (target: object, propertyName: string): void => {
    registerDecorator({
      name: 'isLowerThan',
      target: target.constructor,
      propertyName,
      constraints: [other],
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const otherValue = (args.object as Record<string, unknown>)[args.constraints[0] as string];
          return typeof value !== 'number' || typeof otherValue !== 'number' || value < otherValue;
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be lower than ${args.constraints[0] as string}`;
        },
      },
    });
  };
}

/** UpdateQueuePolicyRequest (contract): scores 0–1000 with onTime > late > walkIn, grace 0–60 minutes. */
export class UpdateQueuePolicyDto {
  @IsInt() @Min(0) @Max(1000) onTimePriorityScore!: number;
  @IsInt() @Min(0) @Max(1000) @IsLowerThan('onTimePriorityScore') latePriorityScore!: number;
  @IsInt() @Min(0) @Max(1000) @IsLowerThan('latePriorityScore') walkInPriorityScore!: number;
  @IsInt() @Min(0) @Max(60) gracePeriodMinutes!: number;
  @IsInt() @Min(1) averageConsultationMinutes!: number;
}

export const AUDIT_SORTS = ['occurredAt,asc', 'occurredAt,desc'] as const;

/** Query of listSchedulingAuditLogs. The upper bound of `size` comes from config (checked in the service). */
export class ListAuditLogsQueryDto {
  @IsOptional() @IsUUID('all') actorUserId?: string;
  @IsOptional() @IsString() @MaxLength(80) resourceType?: string;
  @IsOptional() @IsUUID('all') resourceId?: string;
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) size?: number;
  @IsOptional() @IsIn(AUDIT_SORTS) sort?: (typeof AUDIT_SORTS)[number];
}
