import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DownloadStatus, Prisma } from '@prisma/client';
import { IsBoolean, IsDateString, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { AllowExtension, CurrentUser, ReqMeta, RequestMeta, RequireAnyPermission } from '../common/decorators';
import { AppError } from '../common/http';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { DownloadsService } from './downloads.service';

class CreateDownloadDto {
  @IsString() @MaxLength(60) providerKey: string;
  @IsOptional() @IsString() @MaxLength(200) resourceId?: string;
  @IsOptional() @IsString() @MaxLength(2000) resourceUrl?: string;
  @IsOptional() @IsString() @MaxLength(30) resourceType?: string;
  @IsOptional() @IsString() @MaxLength(20) fileFormat?: string;
  @IsOptional() @IsString() projectId?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) justification?: string;
  @IsOptional() @IsBoolean() confirmDuplicate?: boolean;
}
class ReportDto {
  @IsOptional() @IsString() @MaxLength(20) fileFormat?: string;
  @IsOptional() @IsString() @MaxLength(120) licenseType?: string;
  @IsOptional() @IsString() certificateAssetId?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
class DownloadQuery extends PageQuery {
  @IsOptional() @IsEnum(DownloadStatus) status?: DownloadStatus;
  @IsOptional() @IsString() providerKey?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** `all` lists every request inside the caller's scope (requires downloads.view_all). */
  @IsOptional() @IsString() view?: string;
}

export function requireIdempotencyKey(key: string | undefined): string {
  if (!key || !/^[\w-]{8,100}$/.test(key)) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8-100 characters) with this request');
  return key;
}

@ApiTags('Downloads') @ApiBearerAuth()
@Controller('downloads')
export class DownloadsController {
  constructor(private readonly downloads: DownloadsService, private readonly prisma: PrismaService, private readonly scope: ScopeService) {}

  @Get() @AllowExtension()
  async list(@CurrentUser() user: AuthUser, @Query() q: DownloadQuery) {
    const scopeWhere = q.view === 'all' ? this.scope.ownOrScoped(user, 'downloads.view_all') : { userId: user.id };
    const where: Prisma.DownloadRequestWhereInput = {
      ...(scopeWhere as object), status: q.status, providerKey: q.providerKey, projectId: q.projectId, ...(q.userId && q.view === 'all' ? { AND: [{ userId: q.userId }] } : {}),
      ...(q.from || q.to ? { createdAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } } : {}),
      ...(q.q ? { resourceTitle: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([this.prisma.downloadRequest.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }), this.prisma.downloadRequest.count({ where })]);
    const [users, projects] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, fullName: true } }),
      this.prisma.project.findMany({ where: { id: { in: rows.map((r) => r.projectId).filter(Boolean) as string[] } }, select: { id: true, name: true, code: true } }),
    ]);
    return paged(rows.map((r) => ({ ...this.downloads.serialize(r), userName: users.find((u) => u.id === r.userId)?.fullName, project: projects.find((p) => p.id === r.projectId) ?? null })), total, q);
  }

  @Post() @AllowExtension() @RequireAnyPermission('downloads.request', 'downloads.execute')
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Unique key per intended download; replays return the original request without a second charge' })
  @ApiOperation({ summary: 'Submit a download (API providers) or a download request (manual providers such as Envato Elements)' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateDownloadDto, @Headers('idempotency-key') key: string, @ReqMeta() meta: RequestMeta) {
    return this.downloads.create(user, dto, requireIdempotencyKey(key), meta);
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const r = await this.downloads.load(user, id);
    const license = r.licenseId ? await this.prisma.assetLicense.findUnique({ where: { id: r.licenseId } }) : null;
    return { ...this.downloads.serialize(r), transactions: r.transactions.map((t) => ({ ...t, fileSizeBytes: t.fileSizeBytes?.toString() ?? null })), license, instructions: this.downloads.instructionsFor(r) };
  }

  @Post(':id/execute') @AllowExtension() @HttpCode(200) @RequireAnyPermission('downloads.request', 'downloads.execute')
  @ApiOperation({ summary: 'Obtain the one-time provider URL for an approved API download' })
  execute(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.downloads.execute(user, id, meta);
  }

  @Post(':id/report') @HttpCode(200) @RequireAnyPermission('downloads.request', 'downloads.execute')
  @ApiOperation({ summary: 'Manual workflow: confirm the item was downloaded on the official site and register the licence record' })
  report(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReportDto, @ReqMeta() meta: RequestMeta) {
    return this.downloads.report(user, id, dto, meta);
  }

  @Post(':id/cancel') @HttpCode(204)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.downloads.cancel(user, id, meta);
  }
}
