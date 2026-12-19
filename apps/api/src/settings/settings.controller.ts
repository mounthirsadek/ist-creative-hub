import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsObject } from 'class-validator';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { maskSetting, SETTING_DEFAULTS, SettingKey, SettingsService } from './settings.service';

class SettingValueDto {
  @IsObject()
  value: Record<string, unknown>;
}

@ApiTags('System settings') @ApiBearerAuth()
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService, private readonly audit: AuditService) {}

  @Get() @RequirePermissions('settings.manage')
  all(@CurrentUser() user: AuthUser) {
    return this.settings.all(user.organizationId);
  }

  /** Non-sensitive settings every signed-in employee needs (currencies, product name). */
  @Get('public')
  async publicSettings(@CurrentUser() user: AuthUser) {
    return { currencies: await this.settings.get(user.organizationId, 'currencies'), branding: await this.settings.get(user.organizationId, 'branding') };
  }

  @Put(':key') @RequirePermissions('settings.manage')
  async set(@CurrentUser() user: AuthUser, @Param('key') key: string, @Body() dto: SettingValueDto, @ReqMeta() meta: RequestMeta) {
    if (!(key in SETTING_DEFAULTS)) throw new AppError(404, 'UNKNOWN_SETTING', 'Unknown setting');
    const allowed = Object.keys(SETTING_DEFAULTS[key as SettingKey]);
    const unknown = Object.keys(dto.value).filter((k) => !allowed.includes(k));
    if (unknown.length) throw new AppError(400, 'VALIDATION_ERROR', `Unknown fields: ${unknown.join(', ')}`);
    const before = await this.settings.get(user.organizationId, key as SettingKey);
    const row = await this.settings.set(user.organizationId, key as SettingKey, dto.value, user.id);
    await this.audit.log({ action: 'settings.updated', actor: user, companyId: null, targetType: 'SystemSetting', targetId: key, changes: row.isSecret ? { key } : { before, after: dto.value }, meta });
    return { key, value: maskSetting(key as SettingKey, await this.settings.get(user.organizationId, key as SettingKey)) };
  }
}
