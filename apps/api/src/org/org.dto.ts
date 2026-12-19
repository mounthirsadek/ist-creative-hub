import { ProjectStatus, RoleScope, UserStatus } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from '../auth/auth.dto';
import { PageQuery } from '../common/pagination';

export class CompanyDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsString() @Matches(/^[a-z0-9-]{2,60}$/) slug?: string;
  @IsOptional() @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) brandColor?: string;
  @IsOptional() @IsString() @MaxLength(500) @Matches(/^https:\/\//) logoUrl?: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) defaultCurrency?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class DepartmentDto {
  @IsString() companyId: string;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(30) code?: string;
  @IsOptional() @IsString() managerId?: string | null;
}

export class DepartmentQuery extends PageQuery {
  @IsOptional() @IsString() companyId?: string;
}

export class UserQuery extends PageQuery {
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
  @IsOptional() @IsString() role?: string;
}

export class CreateUserDto {
  @IsString() @MinLength(1) @MaxLength(40) employeeId: string;
  @IsString() @MinLength(2) @MaxLength(160) fullName: string;
  @IsEmail() @MaxLength(254) email: string;
  @IsString() companyId: string;
  @IsOptional() @IsString() departmentId?: string | null;
  @IsOptional() @IsString() @MaxLength(120) jobTitle?: string;
  @IsOptional() @IsString() managerId?: string | null;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) roleKeys: string[];
  /** Optional initial password. When omitted the employee signs in with SSO or receives an admin-issued temporary password. */
  @IsOptional() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password?: string;
  @IsOptional() @IsInt() @Min(0) dailyDownloadLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) monthlyDownloadLimit?: number | null;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(40) employeeId?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) fullName?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() departmentId?: string | null;
  @IsOptional() @IsString() @MaxLength(120) jobTitle?: string;
  @IsOptional() @IsString() managerId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) roleKeys?: string[];
  @IsOptional() @IsInt() @Min(0) dailyDownloadLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) monthlyDownloadLimit?: number | null;
}

export class StatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']) status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ProfileDto {
  @IsOptional() @IsIn(['en', 'ar']) locale?: string;
  @IsOptional() @IsIn(['light', 'dark', 'system']) theme?: string;
}

export class RoleDto {
  @IsOptional() @IsString() @Matches(/^[a-z0-9_]{2,50}$/) key?: string;
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsEnum(RoleScope) scope: RoleScope;
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) permissions: string[];
}

export class ProjectDto {
  @IsString() companyId: string;
  @IsOptional() @IsString() departmentId?: string | null;
  @IsString() @Matches(/^[A-Za-z0-9-_]{2,30}$/) code: string;
  @IsString() @MinLength(2) @MaxLength(160) name: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(160) clientName?: string;
  @IsOptional() @IsEnum(ProjectStatus) status?: ProjectStatus;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() endDate?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) memberIds?: string[];
}

export class ProjectQuery extends PageQuery {
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsEnum(ProjectStatus) status?: ProjectStatus;
  @IsOptional() @IsIn(['true', 'false']) mine?: string;
}

export class MembersDto {
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) userIds: string[];
}
