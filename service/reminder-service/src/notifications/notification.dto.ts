import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

export class InboxQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) page = 0;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean() unreadOnly = false;
  @IsOptional() @IsString() @MaxLength(100) notificationType?: string;
}

export class ChannelPreferenceDto {
  @IsString() @Length(1, 50) channelCode!: string;
  @IsBoolean() isEnabled!: boolean;
}

export class ReplacePreferencesDto {
  @IsArray() @ArrayMaxSize(32) @ValidateNested({ each: true }) @Type(() => ChannelPreferenceDto)
  preferences!: ChannelPreferenceDto[];
}

export class ChannelListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) page = 0;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class TemplateListQueryDto extends ChannelListQueryDto {
  @IsOptional() @IsUUID() notificationChannelId?: string;
  @IsOptional() @IsString() @MaxLength(120) templateCode?: string;
  @IsOptional() @IsString() @MaxLength(12) locale?: string;
}

export class CreateChannelDto {
  @IsString() @Length(2, 50)
  @Matches(/^[A-Z][A-Z0-9_]{1,49}$/)
  channelCode!: string;
  @IsString() @Length(1, 100) displayName!: string;
  @IsOptional() @IsString() @MaxLength(100) providerName?: string | null;
  @IsOptional() @IsBoolean() isActive = false;
  @IsOptional() @IsObject() configuration: Record<string, unknown> = {};
  @IsOptional() @IsString() @MaxLength(255) secretReference?: string | null;
}

export class UpdateChannelDto {
  @IsOptional() @IsString() @Length(1, 100) displayName?: string;
  @IsOptional() @IsString() @MaxLength(100) providerName?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsObject() configuration?: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(255) secretReference?: string | null;
}

export class CreateTemplateDto {
  @IsUUID() notificationChannelId!: string;
  @IsString() @Length(1, 120) templateCode!: string;
  @IsString() @Length(2, 12) locale!: string;
  @IsDefined() @ValidateIf((_object, value) => value !== null) @IsString() subjectTemplate!: string | null;
  @IsString() @Length(1, 50000) bodyTemplate!: string;
}

export class UpdateTemplateDto {
  @IsBoolean() isActive!: boolean;
}

export class IdParamDto {
  @IsUUID() id!: string;
}
