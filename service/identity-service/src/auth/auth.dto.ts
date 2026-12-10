import { IsDateString, IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength, Matches } from 'class-validator';

export class RegisterRequest {
  @IsString() @MinLength(3) @MaxLength(80) @Matches(/^[a-zA-Z0-9._-]+$/) username!: string;
  @IsString() @MinLength(10) @MaxLength(128) password!: string;
  @IsOptional() @IsEmail() @MaxLength(255) email?: string;
  @IsOptional() @IsString() @MaxLength(30) @Matches(/^\+?[0-9 ()-]{7,30}$/) phone?: string;
  @IsString() @MinLength(1) @MaxLength(100) firstName!: string;
  @IsOptional() @IsString() @MaxLength(100) middleName?: string;
  @IsString() @MinLength(1) @MaxLength(100) lastName!: string;
  @IsOptional() @IsDateString() dateOfBirth?: string;
  @IsOptional() @IsIn(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']) gender?: string;
}

export class LoginRequest {
  @IsString() @MinLength(1) @MaxLength(255) usernameOrContact!: string;
  @IsString() @MinLength(1) @MaxLength(128) password!: string;
  @IsOptional() @IsString() @MaxLength(300) deviceInfo?: string;
}

export class RefreshRequest {
  @IsString() @MinLength(20) @MaxLength(500) refreshToken!: string;
}

export class LogoutRequest {
  @IsOptional() @IsString() @MaxLength(500) refreshToken?: string;
}

export class ChangePasswordRequest {
  @IsString() @MinLength(1) @MaxLength(128) currentPassword!: string;
  @IsString() @MinLength(10) @MaxLength(128) newPassword!: string;
}
