import { Transform, Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const USER_STATUSES = ['PENDING', 'ACTIVE', 'LOCKED', 'DISABLED'] as const;
const SCOPE_TYPES = ['SELF', 'ASSIGNED', 'BRANCH', 'GLOBAL'] as const;

export class AdminListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) page = 0;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) size = 20;
  @IsOptional() @IsString() @MaxLength(120) keyword?: string;
  @IsOptional() @IsString() @MaxLength(50) roleCode?: string;
  @IsOptional() @IsIn(USER_STATUSES) status?: typeof USER_STATUSES[number];
  @IsOptional() @IsString() @Matches(/^(username|createdAt|lastLoginAt|roleCode|roleName):(asc|desc)$/) sort = 'createdAt:desc';
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() isSystem?: boolean;
}

export class AdminCreateUserDto {
  @IsString() @MinLength(3) @MaxLength(80) @Matches(/^[a-zA-Z0-9._-]+$/) username!: string;
  @IsOptional() @IsEmail() @MaxLength(255) email?: string;
  @IsOptional() @IsString() @MaxLength(30) @Matches(/^\+?[0-9 ()-]{7,30}$/) phone?: string;
  @IsOptional() @IsString() @MinLength(10) @MaxLength(128) password?: string;
  @IsOptional() @IsIn(USER_STATUSES) status?: typeof USER_STATUSES[number];
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true }) roleIds?: string[];
}

export class AdminUpdateUserDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(80) @Matches(/^[a-zA-Z0-9._-]+$/) username?: string;
  @IsOptional() @IsEmail() @MaxLength(255) email?: string | null;
  @IsOptional() @IsString() @MaxLength(30) @Matches(/^\+?[0-9 ()-]{7,30}$/) phone?: string | null;
  @IsOptional() @IsString() @MinLength(10) @MaxLength(128) password?: string;
  @IsOptional() @IsIn(USER_STATUSES) status?: typeof USER_STATUSES[number];
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true }) roleIds?: string[];
}

export class AdminSetUserStatusDto {
  @IsIn(USER_STATUSES) status!: typeof USER_STATUSES[number];
  @IsOptional() @IsString() @MinLength(3) @MaxLength(500) reason?: string;
}

export class AdminCreateRoleDto {
  @IsString() @MinLength(2) @MaxLength(50) @Matches(/^[A-Z][A-Z0-9_]+$/) roleCode!: string;
  @IsString() @MinLength(2) @MaxLength(100) roleName!: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
}

export class AdminUpdateRoleDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(50) @Matches(/^[A-Z][A-Z0-9_]+$/) roleCode?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(100) roleName?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
}

export class ReplaceUserRolesDto {
  @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true }) roleIds!: string[];
}

export class ReplaceRolePermissionsDto {
  @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true }) permissionIds!: string[];
}

export class UserScopeAssignmentDto {
  @IsUUID() roleId!: string;
  @IsIn(SCOPE_TYPES) scopeType!: typeof SCOPE_TYPES[number];
  @IsOptional() @IsUUID() scopeId?: string | null;
  @IsOptional() @IsDateString({ strict: true }) expiresAt?: string;
}

export class ReplaceUserScopesDto {
  @IsArray() @ArrayUnique((assignment: UserScopeAssignmentDto) => `${assignment.roleId}:${assignment.scopeType}:${assignment.scopeId ?? ''}`)
  @Type(() => UserScopeAssignmentDto) assignments!: UserScopeAssignmentDto[];
}

export class IdentityAuditQueryDto extends AdminListQueryDto {
  @IsOptional() @IsString() @MaxLength(100) actionCode?: string;
  @IsOptional() @IsUUID() actorUserId?: string;
  @IsOptional() @IsUUID() targetUserId?: string;
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}
