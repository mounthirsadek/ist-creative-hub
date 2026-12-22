import { AdapterContext, CapabilityMap, DownloadTicket, LicenseInfo, ModelInfo, NO_CAPABILITIES, ProviderAdapter, ProviderError, ResourceDetail, ResourceSummary, SearchQuery, SearchResult, VerifyResult } from '../provider.types';
import { MagnificClient } from './magnific.client';

type ClientFactory = (ctx: AdapterContext) => MagnificClient;

/** The provider may return `http://` links: they are requested over https, and any other scheme is dropped. */
const httpsUrl = (url: unknown): string | null => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url.replace(/^http:/i, 'https:') : null);

/**
 * Freepik stock content through the unified Magnific API.
 *
 * Endpoints used (official reference: https://docs.magnific.com/api-reference):
 *   GET /v1/resources                                  search photos / vectors / PSDs / templates
 *   GET /v1/resources/{id}                             resource detail
 *   GET /v1/resources/{id}/download[/{format}]         one-time download URL
 *   GET /v1/icons, /v1/icons/{id}, /v1/icons/{id}/download
 *   GET /v1/videos, /v1/videos/{id}, /v1/videos/{id}/download
 *
 * Response field mapping is defensive: unknown / missing fields become null rather than guesses.
 * Download URLs are passed straight to the requesting employee and are never cached or re-served.
 */
export class FreepikStockAdapter implements ProviderAdapter {
  readonly key = 'freepik';
  readonly isMock = false;

  constructor(private readonly client: ClientFactory) {}

  capabilities(): CapabilityMap {
    return { ...NO_CAPABILITIES, verifyConnection: 'supported', authentication: 'supported', search: 'supported', resourceDetails: 'supported', previews: 'supported', download: 'supported', licenseInfo: 'supported', usageTracking: 'manual', creditBalance: 'manual' };
  }

  async verifyConnection(ctx: AdapterContext): Promise<VerifyResult> {
    if (!ctx.credentials.apiKey) return { status: 'CONFIGURATION_REQUIRED', message: 'Enter the API key from the Magnific / Freepik developer dashboard.', capabilities: this.capabilities() };
    try {
      await this.client(ctx).get('/v1/resources', { term: 'office', limit: 1, page: 1 }, 'verify');
      return {
        status: 'CONNECTED',
        message: 'API key accepted. Stock search is available. Download entitlement depends on your plan and is confirmed on the first download. The API does not expose the account credit balance — record it manually under Reconciliation.',
        capabilities: this.capabilities(),
      };
    } catch (err) {
      const e = err as ProviderError;
      const status = ['INVALID_CREDENTIALS', 'INSUFFICIENT_PERMISSIONS', 'RATE_LIMITED', 'DISCONNECTED'].includes(e.status) ? (e.status as VerifyResult['status']) : 'DISCONNECTED';
      return { status, message: e.message, capabilities: this.capabilities() };
    }
  }

  models(): ModelInfo[] {
    return [];
  }

  estimateDownloadCredits(ctx: AdapterContext, resourceType?: string) {
    const rules = ctx.creditRules.download ?? {};
    return rules[resourceType ?? 'default'] ?? rules.default ?? 1;
  }

  estimateGenerationCredits(): number {
    throw new ProviderError('UNSUPPORTED', 'Use the Magnific AI provider for generation');
  }

  licenseInfo(_type?: string, premium?: boolean | null): LicenseInfo {
    return {
      type: premium ? 'Freepik Premium licence' : premium === false ? 'Freepik Free licence' : 'Freepik licence',
      summary: premium === false ? 'Free licence: attribution to the author is required. Commercial use allowed within the licence terms.' : 'Premium licence: no attribution required. Use within the licence terms; no redistribution or resale of the source file.',
      url: 'https://www.freepik.com/legal/terms-of-use',
      attributionRequired: premium === null || premium === undefined ? null : !premium,
    };
  }

  restrictions(): string[] {
    return [
      'Use downloaded files only for approved internal projects of the licensed company.',
      'Do not redistribute, resell or share the original source files outside the project team.',
      'Free-licence items require attribution to the author.',
      'Each download is tracked and may consume provider credits or the plan daily download allowance.',
    ];
  }

  private kind(type?: string): 'icons' | 'videos' | 'resources' {
    return type === 'icon' ? 'icons' : type === 'video' ? 'videos' : 'resources';
  }

  /** Reads the resource number from an item page address, e.g. `https://www.freepik.com/free-photo/white-t-shirt_15667327.htm`. */
  parseResourceUrl(url: string) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new ProviderError('BAD_REQUEST', 'Enter a valid Magnific or Freepik item link');
    }
    if (parsed.protocol !== 'https:' || !/(^|\.)(freepik|magnific)\.com$/.test(parsed.hostname)) throw new ProviderError('BAD_REQUEST', 'The link must be an https page on magnific.com or freepik.com');
    const segments = parsed.pathname.split('/').filter(Boolean);
    const match = /^(?:(.+)[_-])?(\d{3,15})(?:\.html?)?$/.exec(segments[segments.length - 1] ?? '');
    if (!match || segments.length < 2) throw new ProviderError('BAD_REQUEST', 'This is not the page of a single item. Open the image on the website and copy the link from the address bar (it ends with a number, like name_12345.htm)');
    const section = segments.slice(0, -1).join('/');
    const type = /video/i.test(section) ? 'video' : /icon/i.test(section) ? 'icon' : undefined;
    let slug = match[1] ?? '';
    try { slug = decodeURIComponent(slug); } catch { /* keep the raw text */ }
    return { resourceId: match[2], title: slug.replace(/[-_]+/g, ' ').trim() || `Resource ${match[2]}`, canonicalUrl: `${parsed.origin}${parsed.pathname}`, type };
  }

  async search(ctx: AdapterContext, q: SearchQuery): Promise<SearchResult> {
    const kind = this.kind(q.type);
    const query: Record<string, string | number | undefined> = { term: q.term, page: q.page, order: q.order === 'recent' ? 'recent' : 'relevance' };
    if (kind === 'icons') query.per_page = q.limit;
    else query.limit = q.limit;
    if (kind === 'resources') {
      if (q.type && ['photo', 'vector', 'psd'].includes(q.type)) query[`filters[content_type][${q.type}]`] = 1;
      if (q.orientation) query[`filters[orientation][${q.orientation}]`] = 1;
      if (q.license) query[`filters[license][${q.license === 'free' ? 'freemium' : 'premium'}]`] = 1;
    }
    const res = await this.client(ctx).get<any>(`/v1/${kind}`, query, 'search');
    const items: ResourceSummary[] = (Array.isArray(res?.data) ? res.data : []).map((r: any) => this.mapSummary(r, kind));
    const meta = res?.meta ?? {};
    const pagination = meta.pagination ?? meta;
    return { items, page: Number(pagination.current_page ?? q.page), total: pagination.total ?? null, totalPages: pagination.last_page ?? null };
  }

  private mapSummary(r: any, kind: 'icons' | 'videos' | 'resources'): ResourceSummary {
    const licenses: any[] = Array.isArray(r.licenses) ? r.licenses : [];
    const premium = licenses.length ? licenses.some((l) => l.type === 'premium') && !licenses.some((l) => l.type === 'freemium') : typeof r.premium === 'boolean' ? r.premium : r.free_svg === true ? false : null;
    // Search results carry image.source; the detail response carries preview.url, which for some items is the web page, not a picture.
    const detailPreview = typeof r.preview?.url === 'string' && !/\.html?(\?|#|$)/i.test(r.preview.url) ? r.preview.url : null;
    const preview = r.image?.source?.url ?? detailPreview ?? r.thumbnails?.[0]?.url ?? r.thumbnail?.url ?? r.previews?.[0]?.url ?? null;
    return {
      providerKey: this.key,
      id: String(r.id),
      title: r.title ?? r.name ?? `Resource ${r.id}`,
      type: kind === 'icons' ? 'icon' : kind === 'videos' ? 'video' : r.image?.type ?? r.type ?? 'photo',
      previewUrl: httpsUrl(preview),
      sourceUrl: typeof r.url === 'string' ? r.url : `https://www.freepik.com/`,
      premium,
      orientation: r.image?.orientation ?? r.orientation ?? null,
      author: r.author?.name ?? null,
      formats: Array.isArray(r.meta?.available_formats ? Object.keys(r.meta.available_formats) : null) ? Object.keys(r.meta.available_formats) : undefined,
    };
  }

  async getResource(ctx: AdapterContext, id: string, type?: string): Promise<ResourceDetail> {
    const kind = this.kind(type);
    const res = await this.client(ctx).get<any>(`/v1/${kind}/${encodeURIComponent(id)}`, undefined, 'detail');
    const r = res?.data ?? res;
    const summary = this.mapSummary(r, kind);
    return {
      ...summary,
      description: r.description ?? null,
      width: r.dimensions?.width ?? r.image?.source?.width ?? null,
      height: r.dimensions?.height ?? r.image?.source?.height ?? null,
      license: this.licenseInfo(summary.type, summary.premium),
      restrictions: this.restrictions(),
    };
  }

  async getDownload(ctx: AdapterContext, id: string, opts: { type?: string; format?: string }): Promise<DownloadTicket> {
    const kind = this.kind(opts.type);
    const safeId = encodeURIComponent(id);
    const path = kind === 'resources' && opts.format ? `/v1/resources/${safeId}/download/${encodeURIComponent(opts.format)}` : `/v1/${kind}/${safeId}/download`;
    const res = await this.client(ctx).get<any>(path, kind === 'icons' && opts.format ? { format: opts.format } : undefined, 'download', 0);
    const data = Array.isArray(res?.data) ? res.data[0] : res?.data ?? res;
    const url = httpsUrl(data?.url ?? data?.signed_url);
    if (!url) throw new ProviderError('PROVIDER_ERROR', 'The provider did not return a download URL');
    return { url, fileName: data.filename ?? undefined, format: opts.format, providerReference: id };
  }
}
