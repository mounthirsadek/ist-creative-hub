import { Controller, Get, Headers, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditResult, Prisma } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { Response } from 'express';
import { AuthUser } from '../common/auth-user';
import { CryptoService } from '../common/crypto.service';
import { CurrentUser, Public, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { registry } from '../common/metrics';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import { ScopeService } from '../common/scope.service';
import { loadEnv } from '../config/env';
import { NotificationsService } from '../notifications/notifications.service';
import { QueueService } from '../queue/queue.service';
import { StorageService } from '../storage/storage.service';

class AuditQuery extends PageQuery {
  @IsOptional() @IsString() @MaxLength(80) action?: string;
  @IsOptional() @IsString() actorId?: string;
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() @MaxLength(60) targetType?: string;
  @IsOptional() @IsString() targetId?: string;
  @IsOptional() @IsEnum(AuditResult) result?: AuditResult;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

@ApiTags('Audit logs') @ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService, private readonly scope: ScopeService) {}

  /** Read-only. There is intentionally no update or delete endpoint; the database also rejects UPDATE/DELETE on this table. */
  @Get() @RequirePermissions('audit.view')
  async list(@CurrentUser() user: AuthUser, @Query() q: AuditQuery) {
    if (q.companyId) this.scope.assertCompany(user, q.companyId);
    const where: Prisma.AuditLogWhereInput = {
      organizationId: user.organizationId,
      // Company-scoped auditors only see their own company's events; organization-level events (companyId NULL) need organization scope.
      ...(user.scope === 'ORGANIZATION' ? (q.companyId ? { companyId: q.companyId } : {}) : { companyId: user.companyId }),
      action: q.action ? { startsWith: q.action } : undefined, actorId: q.actorId, targetType: q.targetType, targetId: q.targetId, result: q.result,
      ...(q.from || q.to ? { createdAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
      ...(q.q ? { OR: [{ actorEmail: { contains: q.q, mode: 'insensitive' } }, { action: { contains: q.q, mode: 'insensitive' } }, { requestId: q.q }] } : {}),
    };
    if (user.scope === 'SELF' || user.scope === 'DEPARTMENT') throw new AppError(403, 'FORBIDDEN', 'Company-level scope required');
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }), this.prisma.auditLog.count({ where })]);
    return paged(rows, total, q);
  }
}

@ApiTags('System health')
@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService, private readonly storage: StorageService, private readonly queue: QueueService, private readonly notifications: NotificationsService, private readonly crypto: CryptoService) {}

  /** Liveness: the process is up. */
  @Public() @Get('health/live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies needed to serve traffic are reachable. Used by Docker / Coolify health checks. */
  @Public() @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const [db, redis] = await Promise.all([this.prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false), loadEnv().QUEUE_DRIVER === 'inline' ? true : this.redis.ping()]);
    if (!db || !redis) res.status(503);
    return { status: db && redis ? 'ok' : 'degraded', checks: { database: db, redis } };
  }

  @ApiBearerAuth() @Get('system/health') @RequirePermissions('system.health')
  @ApiOperation({ summary: 'Detailed system health for administrators' })
  async detail(@CurrentUser() user: AuthUser) {
    const env = loadEnv();
    const since = new Date(Date.now() - 24 * 3_600_000);
    const [db, redis, storage, queue, connections, failed24h, stuckJobs, failedJobs24h, pendingMigrations] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
      this.redis.ping(),
      this.storage.health(),
      this.queue.stats().catch(() => null),
      this.prisma.providerConnection.findMany({ where: { organizationId: user.organizationId, ...(user.scope === 'ORGANIZATION' ? {} : { OR: [{ companyId: user.companyId }, { companyId: null }] }) }, include: { provider: { select: { name: true, key: true } } } }),
      this.prisma.usageRecord.groupBy({ by: ['providerKey'], where: { organizationId: user.organizationId, type: 'PROVIDER_API_CALL', success: false, occurredAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.generationJob.count({ where: { companyId: { in: user.companyIds }, status: { in: ['QUEUED', 'SUBMITTED', 'PROCESSING'] }, updatedAt: { lt: new Date(Date.now() - 15 * 60_000) } } }),
      this.prisma.generationJob.count({ where: { companyId: { in: user.companyIds }, status: 'FAILED', completedAt: { gte: since } } }),
      this.prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*)::bigint AS count FROM _prisma_migrations WHERE finished_at IS NULL`.then((r) => Number(r[0].count)).catch(() => null),
    ]);
    const recentFailures = await this.prisma.usageRecord.findMany({ where: { organizationId: user.organizationId, type: 'PROVIDER_API_CALL', success: false, occurredAt: { gte: since } }, orderBy: { occurredAt: 'desc' }, take: 20, select: { id: true, providerKey: true, occurredAt: true, metadata: true } });
    return {
      status: db && redis && storage ? 'ok' : 'degraded',
      components: {
        database: { ok: db, pendingMigrations }, redis: { ok: redis }, objectStorage: { ok: storage, driver: env.STORAGE_DRIVER }, queue,
        email: { configured: this.notifications.emailConfigured }, malwareScanner: { configured: !!env.CLAMAV_HOST, required: env.REQUIRE_MALWARE_SCAN }, sso: { enabled: env.OIDC_ENABLED },
        encryption: { currentKeyVersion: this.crypto.currentKeyVersion }, mockProviders: { allowed: env.ALLOW_MOCK_PROVIDERS },
      },
      providers: connections.map((c) => ({ id: c.id, provider: c.provider.name, name: c.name, mode: c.mode, status: c.status, enabled: c.enabled, lastVerifiedAt: c.lastVerifiedAt, lastError: c.lastError, failedCalls24h: failed24h.find((f) => f.providerKey === c.provider.key)?._count._all ?? 0 })),
      jobs: { stuck: stuckJobs, failed24h: failedJobs24h },
      recentProviderFailures: recentFailures,
      version: process.env.APP_VERSION ?? '1.0.0', environment: env.NODE_ENV, serverTime: new Date().toISOString(),
    };
  }

  /** Prometheus scrape endpoint. Protected by METRICS_TOKEN when set; otherwise restrict it at the reverse proxy. */
  @Public() @Get('metrics') @ApiExcludeEndpoint()
  async metrics(@Headers('authorization') auth: string | undefined, @Res() res: Response) {
    const token = loadEnv().METRICS_TOKEN;
    if (token && auth !== `Bearer ${token}`) throw new AppError(401, 'UNAUTHORIZED', 'Invalid metrics token');
    res.setHeader('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  }
}
