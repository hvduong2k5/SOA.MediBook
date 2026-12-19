import { IsIn, IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';
import { DATE_ONLY, PageQuery } from '../slots/slots.dto';

/** Query of listScheduleAffectedAppointments. Dates are local dates (config.timezone) of the appointment. */
export class ListAffectedQueryDto extends PageQuery {
  @IsOptional() @IsUUID('all') branchId?: string;
  @IsOptional() @IsUUID('all') doctorId?: string;
  @IsOptional() @IsIn(['true', 'false']) resolved?: 'true' | 'false';
  @IsOptional() @Matches(DATE_ONLY, { message: 'fromDate must be YYYY-MM-DD' }) @IsISO8601({ strict: true }) fromDate?: string;
  @IsOptional() @Matches(DATE_ONLY, { message: 'toDate must be YYYY-MM-DD' }) @IsISO8601({ strict: true }) toDate?: string;
  @IsOptional() @IsIn(['detectedAt,asc', 'detectedAt,desc']) sort?: 'detectedAt,asc' | 'detectedAt,desc';
}
