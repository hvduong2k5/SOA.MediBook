import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';

export const SLOT_STATUSES = ['OPEN', 'CLOSED', 'CANCELLED'] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) size?: number;
}

/** Query of getSlotAvailability. Dates are local dates in the configured time zone. */
export class AvailabilityQueryDto extends PageQuery {
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsUUID('all') doctorId?: string;
  @IsOptional() @IsUUID('all') specialtyId?: string;
  @Matches(DATE_ONLY, { message: 'fromDate must be YYYY-MM-DD' }) @IsISO8601({ strict: true }) fromDate!: string;
  @Matches(DATE_ONLY, { message: 'toDate must be YYYY-MM-DD' }) @IsISO8601({ strict: true }) toDate!: string;
  @IsOptional() @IsIn(['date,asc', 'date,desc']) sort?: 'date,asc' | 'date,desc';
}

/** Query of listSlots. */
export class ListSlotsQueryDto extends PageQuery {
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsUUID('all') doctorId?: string;
  @IsOptional() @IsUUID('all') specialtyId?: string;
  @IsOptional() @IsUUID('all') roomId?: string;
  @IsOptional() @IsIn(SLOT_STATUSES) status?: SlotStatus;
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @IsOptional() @IsIn(['startsAt,asc', 'startsAt,desc']) sort?: 'startsAt,asc' | 'startsAt,desc';
}

/** ChangeSlotStatusRequest (contract). */
export class ChangeSlotStatusDto {
  @IsIn(SLOT_STATUSES) status!: SlotStatus;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

/** SyncSlotsRequest (syncSlotsFromProviderSchedule). Dates are local dates in the configured time zone. */
export class SyncSlotsDto {
  @Matches(DATE_ONLY, { message: 'fromDate must be YYYY-MM-DD' }) @IsISO8601({ strict: true }) fromDate!: string;
  @Matches(DATE_ONLY, { message: 'toDate must be YYYY-MM-DD' }) @IsISO8601({ strict: true }) toDate!: string;
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsUUID('all') doctorId?: string;
  @IsOptional() @IsUUID('all') doctorScheduleId?: string;
}
