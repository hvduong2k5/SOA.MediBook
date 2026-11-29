import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** CreateSlotReservationRequest (contract). */
export class CreateSlotReservationDto {
  @IsUUID('all') slotId!: string;
  @IsUUID('all') patientId!: string;
}

/** ReasonRequest (contract). */
export class ReasonDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
