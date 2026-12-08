import { IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class RegisterPatientProfileRequest {
  @IsUUID() userId!: string;
  @IsString() @MinLength(1) @MaxLength(40) patientCode!: string;
  @IsString() @MinLength(1) @MaxLength(100) firstName!: string;
  @IsOptional() @IsString() @MaxLength(100) middleName?: string;
  @IsString() @MinLength(1) @MaxLength(100) lastName!: string;
  @IsOptional() @IsDateString() dateOfBirth?: string;
  @IsOptional() @IsIn(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']) gender?: string;
}
