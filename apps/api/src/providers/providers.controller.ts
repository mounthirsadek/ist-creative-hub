import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConnectionMode } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { Response } from 'express';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { AllowExtension, CurrentUser, Public, ReqMeta, RequestMeta, RequireAnyPermission, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { loadEnv } from '../config/env';
import { mockSvg } from './adapters/mock.adapters';
import { ProvidersService } from './providers.service';

class CreateConnectionDto {
  @IsString() providerKey: string;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsEnum(ConnectionMode) mode: ConnectionMode;
  @IsOptional() @IsString() @MaxLength(120) accountType?: string;
}
class CredentialsDto {
  @IsString() @MinLength(8) @MaxLength(500) apiKey: string;
  @IsOptional() @IsBoolean() legacyHeader?: boolean;
}
class ConfigureDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(120) accountType?: string;
  @IsOptional() @IsObject() entitlements?: Record<string, unknown>;
  @IsOptional() @IsObject() creditRules?: { download?: Record<string, number>; models?: Record<string, number> };
  @IsOptional() @IsObject() limits?: Record<string, unknown>;
  @IsOptional() @IsBoolean() disclosedToProvider?: boolean;
  @IsOptional() @IsInt() @Min(1) wizardStep?: number;
}
class BalanceDto {
  @IsInt() @Min(0) balance: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class PolicyDto {
  @IsString() providerKey: string;
  @IsString() @MinLength(3) @MaxLength(200) title: string;
  @IsString() @MinLength(10) @MaxLength(20000) content: string;
}

@ApiTags('Providers & integrations') @ApiBearerAuth()
@Controller('providers')
export class ProvidersController {
  constructor(private readonly providers: ProvidersService, private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get() @AllowExtension()
  @ApiOperation({ summary: 'Provider catalogue with the caller\'s effective access, capabilities, models and pending policy acknowledgements' })
  async catalogue(@CurrentUser() user: AuthUser) {
    const providers = await this.prisma.provider.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    return Promise.all(providers.map(async (p) => {
      const permitted = user.permissions.has(`providers.${p.key}.access`);
      const { connection } = await this.providers.findConnection(user.organizationId, p.key);
      const adapter = connection ? this.providers.adapterFor(p.key, connection.mode) : null;
      const enabled = ((connection?.entitlements ?? {}) as { enabledModels?: string[] }).enabledModels;
      const pending = await this.providers.pendingPolicies(user.id, p.id);
      return {
        key: p.key, name: p.name, description: p.description, websiteUrl: p.websiteUrl, integrationType: p.integrationType,
        available: permitted && !!connection,
        reason: !permitted ? 'NOT_PERMITTED' : !connection ? 'NOT_CONNECTED' : null,
        mode: connection?.mode ?? null, isMock: adapter?.isMock ?? false, status: connection?.status ?? 'CONFIGURATION_REQUIRED',
        capabilities: adapter?.capabilities() ?? null,
        models: adapter && permitted ? adapter.models().filter((m) => (enabled ? enabled.includes(m.key) : m.docsVerified)).map((m) => ({ ...m, estimatedCredits: adapter.estimateGenerationCredits(this.providers.context(connection!), m.key, 1) })) : [],
        license: adapter?.licenseInfo() ?? null, restrictions: adapter?.restrictions() ?? [],
        pendingPolicies: pending.map((x) => ({ id: x.id, title: x.title, version: x.version, content: x.content })),
      };
    }));
  }

  // ── connections (wizard) ──

  @Get('connections') @RequirePermissions('integrations.manage')
  async connections(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.providerConnection.findMany({
      where: { organizationId: user.organizationId },
      include: { provider: true }, orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ ...this.providers.present(r), mockAllowed: loadEnv().ALLOW_MOCK_PROVIDERS }));
  }

  @Get('connections/options') @RequirePermissions('integrations.manage')
  async options() {
    const providers = await this.prisma.provider.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    return { mockAllowed: loadEnv().ALLOW_MOCK_PROVIDERS, providers: providers.map((p) => ({ key: p.key, name: p.name, integrationType: p.integrationType, docsUrl: p.docsUrl, description: p.description, modes: p.integrationType === 'MANUAL' ? ['MANUAL'] : loadEnv().ALLOW_MOCK_PROVIDERS ? ['LIVE', 'MOCK'] : ['LIVE'], models: p.integrationType === 'API' ? this.providers.adapterFor(p.key, 'LIVE').models() : [] })) };
  }

  @Post('connections') @RequirePermissions('integrations.manage')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateConnectionDto, @ReqMeta() meta: RequestMeta) {
    return this.providers.create(user, dto, meta);
  }

  @Put('connections/:id/credentials') @RequirePermissions('integrations.manage')
  @ApiOperation({ summary: 'Store the provider API key (write-only, encrypted at rest with AES-256-GCM)' })
  credentials(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CredentialsDto, @ReqMeta() meta: RequestMeta) {
    return this.providers.setCredentials(user, id, dto, meta);
  }

  @Post('connections/:id/verify') @HttpCode(200) @RequirePermissions('integrations.manage')
  verify(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.providers.verify(user, id, meta);
  }

  @Patch('connections/:id') @RequirePermissions('integrations.manage')
  configure(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ConfigureDto, @ReqMeta() meta: RequestMeta) {
    return this.providers.configure(user, id, dto, meta);
  }

  @Post('connections/:id/enable') @HttpCode(200) @RequirePermissions('integrations.manage')
  enable(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.providers.setEnabled(user, id, true, meta);
  }

  @Post('connections/:id/disable') @HttpCode(200) @RequirePermissions('integrations.manage')
  disable(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.providers.setEnabled(user, id, false, meta);
  }

  @Post('connections/:id/reconcile') @HttpCode(200) @RequireAnyPermission('integrations.manage', 'credits.manage')
  @ApiOperation({ summary: 'Record the provider account balance read manually from the provider dashboard' })
  reconcile(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: BalanceDto, @ReqMeta() meta: RequestMeta) {
    return this.providers.recordManualBalance(user, id, dto.balance, dto.note, meta);
  }

  @Delete('connections/:id') @HttpCode(204) @RequirePermissions('integrations.manage')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.providers.remove(user, id, meta);
  }

  @Post('credentials/reencrypt') @HttpCode(200) @RequirePermissions('integrations.manage', 'settings.manage')
  reencrypt(@CurrentUser() user: AuthUser, @ReqMeta() meta: RequestMeta) {
    return this.providers.reencryptCredentials(user, meta);
  }

  // ── usage policies & acknowledgements ──

  @Get('policies') @RequireAnyPermission('integrations.manage', 'licenses.manage', 'audit.view')
  async policies() {
    const rows = await this.prisma.providerPolicy.findMany({ orderBy: [{ providerId: 'asc' }, { version: 'desc' }], include: { provider: { select: { key: true, name: true } }, _count: { select: { acknowledgments: true } } } });
    return rows;
  }

  @Post('policies') @RequireAnyPermission('integrations.manage', 'licenses.manage')
  @ApiOperation({ summary: 'Publish a new version of a provider usage policy; employees must re-acknowledge before further use' })
  async publishPolicy(@CurrentUser() user: AuthUser, @Body() dto: PolicyDto, @ReqMeta() meta: RequestMeta) {
    const provider = await this.prisma.provider.findUnique({ where: { key: dto.providerKey } });
    if (!provider) throw new AppError(404, 'UNKNOWN_PROVIDER', 'Provider not found');
    const latest = await this.prisma.providerPolicy.findFirst({ where: { providerId: provider.id }, orderBy: { version: 'desc' } });
    const [, policy] = await this.prisma.$transaction([
      this.prisma.providerPolicy.updateMany({ where: { providerId: provider.id, isActive: true }, data: { isActive: false } }),
      this.prisma.providerPolicy.create({ data: { providerId: provider.id, version: (latest?.version ?? 0) + 1, title: dto.title, content: dto.content } }),
    ]);
    await this.audit.log({ action: 'policy.published', actor: user, companyId: null, targetType: 'ProviderPolicy', targetId: policy.id, changes: { provider: dto.providerKey, version: policy.version, title: dto.title }, meta });
    return policy;
  }

  @Post('policies/:id/acknowledge') @AllowExtension() @HttpCode(204)
  async acknowledge(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const policy = await this.prisma.providerPolicy.findFirst({ where: { id, isActive: true } });
    if (!policy) throw new AppError(404, 'NOT_FOUND', 'Policy not found');
    await this.prisma.policyAcknowledgement.upsert({ where: { userId_policyId: { userId: user.id, policyId: id } }, create: { userId: user.id, policyId: id, ip: meta.ip }, update: {} });
    await this.audit.log({ action: 'policy.acknowledged', actor: user, targetType: 'ProviderPolicy', targetId: id, changes: { version: policy.version }, meta });
  }

  /** Placeholder file served for MOCK downloads. Clearly labelled; only reachable when mocks are enabled. */
  @Public() @Get('mock/file/:id')
  mockFile(@Param('id') id: string, @Res() res: Response) {
    if (!loadEnv().ALLOW_MOCK_PROVIDERS) throw new AppError(404, 'NOT_FOUND', 'Not found');
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.send(mockSvg(id.slice(0, 30), 'Simulated download — not a licensed provider asset', 1200, 800));
  }
}
