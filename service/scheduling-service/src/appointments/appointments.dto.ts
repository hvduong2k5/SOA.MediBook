import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PageQuery } from '../slots/slots.dto';

export const APPOINTMENT_STATUSES = ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'EXPIRED'] as const;

/** CreateAppointmentRequest (contract). */
export class CreateAppointmentDto {
  @IsUUID('all') slotId!: string;
  @IsUUID('all') patientId!: string;
  @IsOptional() @IsUUID('all') reservationId?: string;
  @IsOptional() @IsIn(['ONLINE', 'RECEPTION']) source?: 'ONLINE' | 'RECEPTION';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** RescheduleAppointmentRequest (contract). */
export class RescheduleAppointmentDto {
  @IsUUID('all') newSlotId!: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ListAppointmentsQueryDto extends PageQuery {
  @IsOptional() @IsUUID('all') patientId?: string;
  @IsOptional() @IsUUID('all') doctorId?: string;
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsIn(APPOINTMENT_STATUSES) status?: (typeof APPOINTMENT_STATUSES)[number];
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @IsOptional() @IsIn(['scheduledAt,asc', 'scheduledAt,desc']) sort?: 'scheduledAt,asc' | 'scheduledAt,desc';
}

export class HistoryQueryDto extends PageQuery {
  @IsOptional() @IsIn(['occurredAt,asc', 'occurredAt,desc']) sort?: 'occurredAt,asc' | 'occurredAt,desc';
}
