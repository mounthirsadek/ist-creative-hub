import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GenerationStatus, GenerationType, Prisma } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Public, ReqMeta, RequestMeta, RequireAnyPermission } from '../common/decorators';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { StorageService } from '../storage/storage.service';
import { requireIdempotencyKey } from './downloads.controller';
import { GenerationsService } from './generations.service';

class CreateGenerationDto {
  @IsString() @MaxLength(60) providerKey: string;
  @IsEnum(GenerationType) type: GenerationType;
  @IsString() @MaxLength(80) model: string;
  @IsOptional() @IsString() @MaxLength(4000) prompt?: string;
  @IsOptional() @IsString() projectId?: string | null;
  @IsOptional() @IsString() @MaxLength(10) aspectRatio?: string;
  @IsOptional() @IsString() @MaxLength(10) resolution?: string;
  @IsOptional() @IsInt() @Min(1) @Max(8) numOutputs?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) referenceAssetIds?: string[];
  @IsOptional() @IsObject() params?: Record<string, unknown>;
}
class GenerationQuery extends PageQuery {
  @IsOptional() @IsEnum(GenerationStatus) status?: GenerationStatus;
  @IsOptional() @IsEnum(GenerationType) type?: GenerationType;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsString() view?: string;
}

@ApiTags('AI generation jobs') @ApiBearerAuth()
@Controller()
export class GenerationsController {
  constructor(private readonly generations: GenerationsService, private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly storage: StorageService) {}

  @Get('generations')
  async list(@CurrentUser() user: AuthUser, @Query() q: GenerationQuery) {
    const scopeWhere = q.view === 'all' ? this.scope.ownOrScoped(user, 'ai.view_all') : { userId: user.id };
    const where: Prisma.GenerationJobWhereInput = { ...(scopeWhere as object), status: q.status, type: q.type, projectId: q.projectId, ...(q.q ? { prompt: { contains: q.q, mode: 'insensitive' } } : {}) };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([this.prisma.generationJob.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { outputs: { orderBy: { index: 'asc' }, take: 4 } } }), this.prisma.generationJob.count({ where })]);
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, fullName: true } });
    const data = await Promise.all(rows.map(async (r) => ({
      ...r, userName: users.find((u) => u.id === r.userId)?.fullName,
      outputs: await Promise.all(r.outputs.map(async (o) => ({ ...o, previewUrl: o.storageKey ? await this.storage.signedUrl(o.storageKey, { inline: true, contentType: o.mimeType ?? undefined }) : null }))),
    })));
    return paged(data, total, q);
  }

  @Post('generations') @RequireAnyPermission('ai.generate_image', 'ai.generate_video', 'ai.upscale')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Create an asynchronous AI job. Returns immediately; poll GET /generations/{id} for progress.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateGenerationDto, @Headers('idempotency-key') key: string, @ReqMeta() meta: RequestMeta) {
    return this.generations.create(user, dto, requireIdempotencyKey(key), meta);
  }

  @Get('generations/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.generations.load(user, id);
  }

  @Post('generations/:id/cancel') @HttpCode(204)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.generations.cancel(user, id, meta);
  }

  @Post('generations/:id/retry') @RequireAnyPermission('ai.generate_image', 'ai.generate_video', 'ai.upscale')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Explicitly retry a failed job as a new job (failed jobs are never retried automatically)' })
  retry(@CurrentUser() user: AuthUser, @Param('id') id: string, @Headers('idempotency-key') key: string, @ReqMeta() meta: RequestMeta) {
    return this.generations.retry(user, id, requireIdempotencyKey(key), meta);
  }

  @Public() @Post('webhooks/magnific/:token/:jobId') @HttpCode(204) @ApiExcludeEndpoint()
  webhook(@Param('token') token: string, @Param('jobId') jobId: string) {
    return this.generations.onWebhook(token, jobId);
  }
}
