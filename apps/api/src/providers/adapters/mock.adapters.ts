import { GenerationType } from '@prisma/client';
import { AdapterContext, CapabilityMap, DownloadTicket, GenerateRequest, LicenseInfo, ModelInfo, NO_CAPABILITIES, ProviderAdapter, ProviderError, ResourceDetail, ResourceSummary, SearchQuery, SearchResult, TaskResult, VerifyResult } from '../provider.types';

/**
 * MOCK adapters — simulated providers for development, demos and automated tests.
 * They never contact a provider, never cost money, and everything they return is labelled as MOCK.
 * They can only be used when ALLOW_MOCK_PROVIDERS=true (off by default in production) and a connection is
 * explicitly created in MOCK mode; mock records are flagged (`isMock`) end to end.
 */
export function mockSvg(label: string, sub = 'Simulated data — not a provider asset', w = 800, h = 600, hue = 190) {
  const esc = (s: string) => s.replace(/[<>&"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,22%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},55%,38%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="46%" fill="#fff" font-family="sans-serif" font-size="${Math.round(w / 22)}" font-weight="700" text-anchor="middle">MOCK · ${esc(label).slice(0, 40)}</text><text x="50%" y="56%" fill="#ffffffcc" font-family="sans-serif" font-size="${Math.round(w / 40)}" text-anchor="middle">${esc(sub)}</text></svg>`;
}
const dataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

const LICENSE: LicenseInfo = { type: 'MOCK — no licence', summary: 'Simulated resource. No licence is granted and nothing was downloaded from a provider.', url: 'about:blank', attributionRequired: null };

export class MockStockAdapter implements ProviderAdapter {
  readonly isMock = true;
  constructor(readonly key: string, private readonly publicUrl: string) {}

  capabilities(): CapabilityMap {
    return { ...NO_CAPABILITIES, verifyConnection: 'supported', authentication: 'supported', search: 'supported', resourceDetails: 'supported', previews: 'supported', download: 'supported', licenseInfo: 'supported' };
  }
  async verifyConnection(): Promise<VerifyResult> {
    return { status: 'CONNECTED', message: 'MOCK connection — simulated provider, no real API calls are made.', capabilities: this.capabilities(), account: { mock: true } };
  }
  models(): ModelInfo[] { return []; }
  estimateDownloadCredits(ctx: AdapterContext, resourceType?: string) {
    return ctx.creditRules.download?.[resourceType ?? 'default'] ?? ctx.creditRules.download?.default ?? 1;
  }
  estimateGenerationCredits(): number { throw new ProviderError('UNSUPPORTED', 'Not supported'); }
  licenseInfo(): LicenseInfo { return LICENSE; }
  restrictions(): string[] { return ['MOCK provider: results are simulated and must not be used in real work.']; }

  private item(term: string, type: string, i: number): ResourceSummary {
    const id = `mock-${type}-${hash(term)}-${i}`;
    return { providerKey: this.key, id, title: `[MOCK] ${term || 'Sample'} ${type} #${i + 1}`, type, previewUrl: dataUri(mockSvg(`${term || type} #${i + 1}`, 'Simulated search result', 480, 360, (hash(id) % 360))), sourceUrl: `${this.publicUrl}/api/v1/providers/mock/file/${id}`, premium: i % 3 !== 0, orientation: 'landscape', author: 'Mock Author', formats: type === 'vector' ? ['svg', 'eps'] : type === 'video' ? ['mp4'] : ['jpg'], isMock: true };
  }
  async search(_ctx: AdapterContext, q: SearchQuery): Promise<SearchResult> {
    const type = q.type ?? 'photo';
    const total = 48;
    const start = (q.page - 1) * q.limit;
    const items = Array.from({ length: Math.max(0, Math.min(q.limit, total - start)) }, (_, i) => this.item(q.term, type, start + i)).filter((r) => !q.license || (q.license === 'premium') === r.premium);
    return { items, page: q.page, total, totalPages: Math.ceil(total / q.limit) };
  }
  async getResource(_ctx: AdapterContext, id: string, type?: string): Promise<ResourceDetail> {
    // A number read from a real item link still opens a clearly labelled sample, so the link flow can be tried without a provider key.
    if (/^\d{3,15}$/.test(id)) id = `mock-${type ?? 'photo'}-${id}-0`;
    if (!id.startsWith('mock-')) throw new ProviderError('NOT_FOUND', 'Mock resource not found');
    const n = Number(id.split('-').pop());
    return { ...this.item('Sample', type ?? id.split('-')[1] ?? 'photo', n), id, description: 'Simulated resource for development and testing.', width: 4000, height: 3000, license: LICENSE, restrictions: this.restrictions() };
  }
  async getDownload(_ctx: AdapterContext, id: string, opts: { format?: string }): Promise<DownloadTicket> {
    if (id.includes('fail')) throw new ProviderError('PROVIDER_ERROR', 'Simulated provider failure');
    return { url: `${this.publicUrl}/api/v1/providers/mock/file/${encodeURIComponent(id)}`, fileName: `${id}.svg`, format: opts.format ?? 'svg', sizeBytes: 1024, providerReference: `mockref-${id}` };
  }
}

const MOCK_MODELS: ModelInfo[] = [
  { key: 'mock-image', name: 'Mock Image', type: 'TEXT_TO_IMAGE', description: 'Simulated text-to-image.', defaultCredits: 10, aspectRatios: ['1:1', '16:9', '9:16', '4:3'], resolutions: ['1k', '2k'], maxOutputs: 4, requiresReferenceImage: false, docsVerified: true },
  { key: 'mock-img2img', name: 'Mock Image-to-Image', type: 'IMAGE_TO_IMAGE', description: 'Simulated image-to-image.', defaultCredits: 12, aspectRatios: ['1:1', '16:9'], maxOutputs: 2, requiresReferenceImage: true, docsVerified: true },
  { key: 'mock-video', name: 'Mock Video', type: 'TEXT_TO_VIDEO', description: 'Simulated text-to-video.', defaultCredits: 300, resolutions: ['5', '10'], maxOutputs: 1, requiresReferenceImage: false, docsVerified: true },
  { key: 'mock-img2video', name: 'Mock Image-to-Video', type: 'IMAGE_TO_VIDEO', description: 'Simulated image-to-video.', defaultCredits: 350, resolutions: ['5', '10'], maxOutputs: 1, requiresReferenceImage: true, docsVerified: true },
  { key: 'mock-upscale', name: 'Mock Upscaler', type: 'UPSCALE', description: 'Simulated upscaling.', defaultCredits: 40, resolutions: ['2x', '4x'], maxOutputs: 1, requiresReferenceImage: true, docsVerified: true },
  { key: 'mock-remove-bg', name: 'Mock Background Removal', type: 'REMOVE_BACKGROUND', description: 'Simulated background removal.', defaultCredits: 5, maxOutputs: 1, requiresReferenceImage: true, docsVerified: true },
  { key: 'mock-expand', name: 'Mock Expand', type: 'EXPAND', description: 'Simulated image expansion.', defaultCredits: 20, maxOutputs: 1, requiresReferenceImage: true, docsVerified: true },
  { key: 'mock-edit', name: 'Mock Edit', type: 'EDIT', description: 'Simulated image editing.', defaultCredits: 20, maxOutputs: 1, requiresReferenceImage: true, docsVerified: true },
  { key: 'mock-prompt', name: 'Mock Prompt Enhancer', type: 'PROMPT_ENHANCE', description: 'Simulated prompt enhancement.', defaultCredits: 1, maxOutputs: 1, requiresReferenceImage: false, docsVerified: true },
];

export class MockAiAdapter implements ProviderAdapter {
  readonly isMock = true;
  /** In-memory task table: taskId → request snapshot. Lost on restart, which is fine for a simulator. */
  private static tasks = new Map<string, { request: GenerateRequest; createdAt: number; polls: number }>();
  static submissions = 0;
  static completionDelayMs = 150;

  constructor(readonly key: string) {}

  capabilities(): CapabilityMap {
    return { ...NO_CAPABILITIES, verifyConnection: 'supported', authentication: 'supported', aiImage: 'supported', aiVideo: 'supported', upscale: 'supported', removeBackground: 'supported', imageExpand: 'supported', imageEdit: 'supported', promptEnhance: 'supported', licenseInfo: 'supported' };
  }
  async verifyConnection(): Promise<VerifyResult> {
    return { status: 'CONNECTED', message: 'MOCK connection — simulated AI provider, no real generations and no charges.', capabilities: this.capabilities(), account: { mock: true } };
  }
  models(): ModelInfo[] { return MOCK_MODELS; }
  estimateDownloadCredits(): number { return 0; }
  estimateGenerationCredits(ctx: AdapterContext, model: string, numOutputs: number) {
    const m = MOCK_MODELS.find((x) => x.key === model);
    if (!m) throw new ProviderError('UNSUPPORTED', `Unknown model "${model}"`);
    return (ctx.creditRules.models?.[model] ?? m.defaultCredits) * Math.max(1, numOutputs);
  }
  licenseInfo(): LicenseInfo { return LICENSE; }
  restrictions(): string[] { return ['MOCK provider: outputs are placeholders and must not be published.']; }

  async generate(_ctx: AdapterContext, request: GenerateRequest): Promise<TaskResult> {
    const model = MOCK_MODELS.find((m) => m.key === request.model && m.type === request.type);
    if (!model) throw new ProviderError('UNSUPPORTED', `Model "${request.model}" is not available for this operation`);
    if (request.prompt?.includes('[reject]')) throw new ProviderError('BAD_REQUEST', 'Simulated provider validation error');
    if (request.prompt?.includes('[ratelimit]')) throw new ProviderError('RATE_LIMITED', 'Simulated provider rate limit', 429, 30);
    MockAiAdapter.submissions++;
    const taskId = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    MockAiAdapter.tasks.set(taskId, { request, createdAt: Date.now(), polls: 0 });
    return { taskId, state: 'PENDING', progress: 0 };
  }

  async getTask(_ctx: AdapterContext, _type: GenerationType, _model: string, taskId: string): Promise<TaskResult> {
    const task = MockAiAdapter.tasks.get(taskId);
    if (!task) return { taskId, state: 'FAILED', error: 'Simulated task not found (the mock task table is in-memory and was reset)' };
    task.polls++;
    const { request } = task;
    if (request.prompt?.includes('[fail]')) return { taskId, state: 'FAILED', error: 'Simulated generation failure' };
    if (Date.now() - task.createdAt < MockAiAdapter.completionDelayMs) return { taskId, state: 'PROCESSING', progress: 50 };
    if (request.type === 'PROMPT_ENHANCE') return { taskId, state: 'COMPLETED', progress: 100, outputs: [{ text: `[MOCK enhanced] ${request.prompt ?? ''}, highly detailed, soft studio lighting, professional composition` }] };
    const [w, h] = request.aspectRatio === '16:9' ? [1280, 720] : request.aspectRatio === '9:16' ? [720, 1280] : [1024, 1024];
    const outputs = Array.from({ length: request.numOutputs }, (_, i) => ({ dataBase64: Buffer.from(mockSvg(`${request.type} ${i + 1}`, (request.prompt ?? request.model).slice(0, 60), w, h, (hash(taskId) + i * 40) % 360)).toString('base64'), mimeType: 'image/svg+xml' }));
    return { taskId, state: 'COMPLETED', progress: 100, outputs };
  }
}
