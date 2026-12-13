import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

/** Query of the daily statistics lists (contract: fromDate/toDate required dates). */
export class DailyStatisticsQueryDto {
  @IsDateString()
  fromDate!: string;

  @IsDateString()
  toDate!: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  size?: number;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  sort?: string;
}

/** No-show statistics additionally filter by doctor. */
export class NoShowStatisticsQueryDto extends DailyStatisticsQueryDto {
  @IsOptional()
  @IsUUID()
  doctorId?: string;
}

/** Query of GET /api/v1/statistics/queues/wait-times (single aggregate, no pagination). */
export class QueueWaitTimeQueryDto {
  @IsDateString()
  fromDate!: string;

  @IsDateString()
  toDate!: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;
}
