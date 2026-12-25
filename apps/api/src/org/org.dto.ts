import { UserStatus } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from '../auth/auth.dto';
import { PageQuery } from '../common/pagination';
import { ALL_PERMISSION_KEYS, PermissionKey } from '../common/permissions';

const MAX_CREDITS = 100_000_000;

export class UserQuery extends PageQuery {
  @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
}

/** Access and credits live on the account itself. */
class AccountSettingsDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(40) employeeId?: string;
  @IsOptional() @IsString() @MaxLength(120) jobTitle?: string;
  /** Full access to everything, including other administrators. */
  @IsOptional() @IsBoolean() isAdmin?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsIn(ALL_PERMISSION_KEYS, { each: true }) permissions?: PermissionKey[];
  /** Credits the person can spend from now on (replaces the current available balance). */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_CREDITS) credits?: number;
  /** Credits the person starts every month with; 0 switches the monthly renewal off. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_CREDITS) monthlyCredits?: number;
  @IsOptional() @IsInt() @Min(0) dailyDownloadLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) monthlyDownloadLimit?: number | null;
}

export class CreateUserDto extends AccountSettingsDto {
  @IsString() @MinLength(2) @MaxLength(160) fullName: string;
  @IsEmail() @MaxLength(254) email: string;
  /** Optional initial password. When omitted a temporary password is generated and shown once. */
  @IsOptional() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password?: string;
}

export class UpdateUserDto extends AccountSettingsDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) fullName?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

export class StatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']) status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ProfileDto {
  @IsOptional() @IsIn(['en', 'ar']) locale?: string;
  @IsOptional() @IsIn(['light', 'dark', 'system']) theme?: string;
}
