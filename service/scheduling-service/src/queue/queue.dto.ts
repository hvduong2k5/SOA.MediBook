import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { DATE_ONLY, PageQuery } from '../slots/slots.dto';

export const QUEUE_TICKET_STATUSES = [
  'WAITING',
  'CALLED',
  'IN_PROGRESS',
  'COMPLETED',
  'LATE',
  'NO_SHOW',
  'TRANSFERRED',
  'CANCELLED',
] as const;
export type QueueTicketStatus = (typeof QUEUE_TICKET_STATUSES)[number];
export const DOCTOR_STATES = ['AVAILABLE', 'BUSY', 'ON_BREAK', 'OFFLINE'] as const;

/** CheckInRequest (contract). */
export class CheckInDto {
  @IsUUID('all') appointmentId!: string;
  @IsOptional() @IsIn(['ONLINE', 'RECEPTION', 'SELF_SERVICE']) checkInMethod?: 'ONLINE' | 'RECEPTION' | 'SELF_SERVICE';
}

/** CreateWalkInRequest (contract). */
export class CreateWalkInDto {
  @IsUUID('all') patientId!: string;
  @IsUUID('all') branchId!: string;
  @IsOptional() @IsUUID('all') specialtyId?: string;
  @IsOptional() @IsUUID('all') requestedDoctorId?: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

/** CallNextQueueTicketRequest (contract). */
export class CallNextDto {
  @IsOptional() @IsUUID('all') roomId?: string;
}

/** DispatchQueueTicketRequest (contract). */
export class DispatchDto {
  @IsUUID('all') doctorId!: string;
  @IsOptional() @IsUUID('all') roomId?: string;
}

/** TransferQueueTicketRequest (contract). */
export class TransferDto {
  @IsUUID('all') toDoctorId!: string;
  @IsOptional() @IsUUID('all') toRoomId?: string;
  @IsString() @MaxLength(500) reason!: string;
}

/** ReprioritizeQueueTicketRequest (contract). */
export class ReprioritizeDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(1000) priorityScore!: number;
  @IsString() @MaxLength(500) reason!: string;
}

/** SetDoctorOperationalStatusRequest (contract). */
export class SetDoctorStatusDto {
  @IsIn(DOCTOR_STATES) state!: (typeof DOCTOR_STATES)[number];
  @IsOptional() @IsUUID('all') roomId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ListQueueTicketsQueryDto extends PageQuery {
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsUUID('all') doctorId?: string;
  @IsOptional() @IsUUID('all') roomId?: string;
  @IsOptional() @IsIn(QUEUE_TICKET_STATUSES) status?: QueueTicketStatus;
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'date must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  date?: string;
  @IsOptional() @IsIn(['priorityScore,desc']) sort?: 'priorityScore,desc';
}

export class ListCheckInsQueryDto extends PageQuery {
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsUUID('all') doctorId?: string;
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'date must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  date?: string;
  @IsOptional() @IsIn(['checkedInAt,asc', 'checkedInAt,desc']) sort?: 'checkedInAt,asc' | 'checkedInAt,desc';
}

export class ListMyQueueTicketsQueryDto extends PageQuery {
  @IsOptional() @IsIn(QUEUE_TICKET_STATUSES) status?: QueueTicketStatus;
  @IsOptional() @IsIn(['checkedInAt,asc', 'checkedInAt,desc']) sort?: 'checkedInAt,asc' | 'checkedInAt,desc';
}

export class ListQueueEventsQueryDto extends PageQuery {
  @IsOptional() @IsIn(['occurredAt,asc', 'occurredAt,desc']) sort?: 'occurredAt,asc' | 'occurredAt,desc';
}

export class ListQueueAssignmentsQueryDto extends PageQuery {
  @IsOptional() @IsIn(['assignedAt,asc', 'assignedAt,desc']) sort?: 'assignedAt,asc' | 'assignedAt,desc';
}

export class ListQueueTransfersQueryDto extends PageQuery {
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsUUID('all') queueTicketId?: string;
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @IsOptional() @IsIn(['transferredAt,asc', 'transferredAt,desc']) sort?: 'transferredAt,asc' | 'transferredAt,desc';
}
