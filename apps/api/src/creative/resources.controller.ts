import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { AllowExtension, CurrentUser, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { ProvidersService } from '../providers/providers.service';
import { EnvatoElementsAdapter } from '../providers/adapters/envato-elements.adapter';
import { FreepikStockAdapter } from '../providers/adapters/freepik-stock.adapter';
import { ResourceSummary } from '../providers/provider.types';

class SearchDto {
  @IsString() @MinLength(1) @MaxLength(200) term: string;
  /** Comma separated provider keys; omitted = every provider the caller can search. */
  @IsOptional() @IsString() @MaxLength(200) providers?: string;
  @IsOptional() @IsIn(['photo', 'vector', 'psd', 'template', 'icon', 'video']) type?: string;
  @IsOptional() @IsIn(['landscape', 'portrait', 'square', 'panoramic']) orientation?: string;
  @IsOptional() @IsIn(['free', 'premium']) license?: 'free' | 'premium';
  @IsOptional() @IsIn(['relevance', 'recent']) order?: 'relevance' | 'recent';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}
class ResolveDto {
  @IsString() @MaxLength(2000) url: string;
}
class DetailQuery {
  @IsOptional() @IsString() @MaxLength(30) type?: string;
}
class FavoriteDto {
  @IsString() providerKey: string;
  @IsString() @MaxLength(200) resourceId: string;
  @IsOptional() @IsString() @MaxLength(30) resourceType?: string;
  @IsString() @MaxLength(300) title: string;
  @IsOptional() @IsString() @MaxLength(100_000) @Matches(/^(https:\/\/|data:image\/)/) previewUrl?: string;
  @IsOptional() @IsString() @MaxLength(2000) @Matches(/^https?:\/\//) sourceUrl?: string;
  /** Adds the favourite to a project collection. */
  @IsOptional() @IsString() projectId?: string | null;
}

@ApiTags('Creative resources') @ApiBearerAuth()
@Controller('resources')
export class ResourcesController {
  // Used for reading links only; a client is never created.
  private readonly stockLinks = new FreepikStockAdapter(() => { throw new Error('not available'); });
  private readonly envatoLinks = new EnvatoElementsAdapter();

  constructor(private readonly providers: ProvidersService, private readonly prisma: PrismaService, private readonly scope: ScopeService) {}

  @Get('search') @RequirePermissions('resources.search')
  @ApiOperation({ summary: 'Global search across every authorised integration that supports search' })
  async search(@CurrentUser() user: AuthUser, @Query() q: SearchDto) {
    const all = await this.prisma.provider.findMany({ where: { isActive: true } });
    const requested = q.providers?.split(',').map((s) => s.trim()).filter(Boolean);
    const results: { providerKey: string; providerName: string; status: 'ok' | 'unsupported' | 'unavailable' | 'error'; message?: string; isMock?: boolean; externalSearchUrl?: string; items: ResourceSummary[]; total: number | null; totalPages: number | null }[] = [];
    // AI-only providers have nothing to search. Manual providers stay: they answer with a link to the official site.
    const searchable = (p: (typeof all)[number]) => p.integrationType === 'MANUAL' || (p.capabilities as Record<string, string> | null)?.search !== 'unsupported';
    await Promise.all(all.filter((p) => (requested ? requested.includes(p.key) : searchable(p))).map(async (p) => {
      const base = { providerKey: p.key, providerName: p.name, items: [], total: null, totalPages: null };
      try {
        const r = await this.providers.resolve(user, p.key);
        if (!r.adapter.search || r.adapter.capabilities().search !== 'supported') {
          // No simulated results for providers without a search API — link to the official site instead.
          results.push({ ...base, status: 'unsupported', message: `${p.name} does not offer search through an API. Search on the official site, then submit the item URL as a download request.`, externalSearchUrl: p.key === 'envato_elements' ? `https://elements.envato.com/all-items/${encodeURIComponent(q.term)}` : p.websiteUrl ?? undefined });
          return;
        }
        const found = await this.providers.call(user, r, 'search', () => r.adapter.search!(r.ctx, { term: q.term, page: q.page ?? 1, limit: q.limit ?? 24, type: q.type, orientation: q.orientation, license: q.license, order: q.order }));
        results.push({ ...base, status: 'ok', isMock: r.adapter.isMock, items: found.items, total: found.total, totalPages: found.totalPages });
      } catch (err) {
        const e = err as AppError;
        // An unfiltered search covers what the caller may use; a provider they were never granted is not a failure.
        if (!requested && e.code === 'PROVIDER_ACCESS_NOT_GRANTED') return;
        results.push({ ...base, status: e.getStatus?.() >= 500 || e.code?.startsWith('PROVIDER_') ? 'error' : 'unavailable', message: e.message });
      }
    }));
    await this.prisma.usageRecord.create({ data: { organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, type: 'SEARCH', metadata: { term: q.term.slice(0, 100), providers: results.filter((r) => r.status === 'ok').map((r) => r.providerKey) } } });
    return { term: q.term, page: q.page ?? 1, results: results.sort((a, b) => a.providerName.localeCompare(b.providerName)) };
  }

  @Get('resolve') @AllowExtension() @RequirePermissions('resources.search')
  @ApiOperation({ summary: 'Identify the resource behind an official item link. Reads the address only: nothing is fetched or charged' })
  resolveUrl(@Query() q: ResolveDto) {
    const url = q.url.trim();
    const manual = /^https?:\/\/([\w-]+\.)*envato\.com\//i.test(url);
    try {
      const r = manual ? this.envatoLinks.parseResourceUrl(url) : this.stockLinks.parseResourceUrl(url);
      return { providerKey: manual ? 'envato_elements' : 'freepik', id: r.resourceId, type: 'type' in r ? r.type ?? null : null, title: r.title, url: r.canonicalUrl, workflow: manual ? 'MANUAL' : 'API' };
    } catch (err) {
      throw new AppError(400, 'INVALID_RESOURCE_URL', (err as Error).message);
    }
  }

  @Get('recent') @RequirePermissions('resources.search')
  async recent(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.usageRecord.findMany({ where: { userId: user.id, type: 'RESOURCE_VIEW' }, orderBy: { occurredAt: 'desc' }, take: 60 });
    const seen = new Set<string>();
    return rows.filter((r) => { const k = `${r.providerKey}:${r.referenceId}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 24).map((r) => ({ providerKey: r.providerKey, id: r.referenceId, viewedAt: r.occurredAt, ...(r.metadata as object) }));
  }

  @Get('favorites')
  favorites(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string) {
    return this.prisma.favorite.findMany({ where: { userId: user.id, ...(projectId ? { projectId } : {}) }, orderBy: { createdAt: 'desc' }, take: 500 });
  }

  @Post('favorites')
  async addFavorite(@CurrentUser() user: AuthUser, @Body() dto: FavoriteDto) {
    if (!(await this.prisma.provider.count({ where: { key: dto.providerKey } }))) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown provider');
    if (dto.projectId) await this.scope.assertProject(user, dto.projectId);
    const key = { userId_providerKey_resourceId: { userId: user.id, providerKey: dto.providerKey, resourceId: dto.resourceId } };
    return this.prisma.favorite.upsert({ where: key, create: { ...dto, userId: user.id }, update: { projectId: dto.projectId ?? null, title: dto.title, previewUrl: dto.previewUrl, sourceUrl: dto.sourceUrl } });
  }

  @Delete('favorites/:id') @HttpCode(204)
  async removeFavorite(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.prisma.favorite.deleteMany({ where: { id, userId: user.id } });
  }

  @Get(':providerKey/:id') @AllowExtension() @RequirePermissions('resources.search')
  @ApiOperation({ summary: 'Resource detail with formats, licence, restrictions and estimated credit cost' })
  async detail(@CurrentUser() user: AuthUser, @Param('providerKey') providerKey: string, @Param('id') id: string, @Query() q: DetailQuery) {
    const r = await this.providers.resolve(user, providerKey);
    if (!r.adapter.getResource) throw new AppError(400, 'PROVIDER_UNSUPPORTED', `${r.provider.name} does not expose resource details through an API`);
    const detail = await this.providers.call(user, r, 'detail', () => r.adapter.getResource!(r.ctx, id, q.type));
    await this.prisma.usageRecord.create({ data: { organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, providerKey, type: 'RESOURCE_VIEW', referenceType: 'Resource', referenceId: id, metadata: { title: detail.title, type: detail.type, previewUrl: detail.previewUrl?.startsWith('https://') ? detail.previewUrl : null, sourceUrl: detail.sourceUrl } } });
    return { ...detail, estimatedCredits: r.adapter.estimateDownloadCredits(r.ctx, detail.type), estimateIsInternal: true, isMock: r.adapter.isMock, favorite: !!(await this.prisma.favorite.count({ where: { userId: user.id, providerKey, resourceId: id } })) };
  }
}
