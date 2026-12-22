import { GenerationType } from '@prisma/client';
import { AdapterContext, CapabilityMap, GenerateRequest, LicenseInfo, ModelInfo, NO_CAPABILITIES, ProviderAdapter, ProviderError, TaskResult, TaskState, VerifyResult } from '../provider.types';
import { MagnificClient } from './magnific.client';

type ClientFactory = (ctx: AdapterContext) => MagnificClient;

interface CatalogEntry extends ModelInfo {
  path: string;
  /** Status path template; `{id}` is replaced with the task id. Absent = synchronous endpoint. */
  statusPath?: string;
  build: (r: GenerateRequest) => { body: Record<string, unknown>; form?: boolean };
}

const MYSTIC_RATIOS: Record<string, string> = { '1:1': 'square_1_1', '16:9': 'widescreen_16_9', '9:16': 'social_story_9_16', '4:3': 'classic_4_3', '3:4': 'traditional_3_4', '3:2': 'standard_3_2', '2:3': 'portrait_2_3' };
const img = (r: GenerateRequest) => {
  if (!r.referenceImages[0]) throw new ProviderError('BAD_REQUEST', 'A reference image is required for this tool');
  return r.referenceImages[0].base64;
};
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));

/**
 * Model catalogue for the Magnific API.
 *
 * `docsVerified: true`  — endpoint path confirmed against docs.magnific.com when this adapter was written.
 * `docsVerified: false` — path taken from the pre-rebrand Freepik API reference and NOT re-confirmed; such models
 *                         are disabled until an administrator enables them in the connection wizard after
 *                         checking the current reference and the organisation's API entitlement.
 * `defaultCredits` are internal estimates for budgeting, not provider prices.
 */
export const MAGNIFIC_CATALOG: CatalogEntry[] = [
  {
    key: 'mystic', name: 'Mystic', type: 'TEXT_TO_IMAGE', description: 'Photorealistic text-to-image up to 4K.', defaultCredits: 50, maxOutputs: 1, requiresReferenceImage: false, docsVerified: true,
    aspectRatios: Object.keys(MYSTIC_RATIOS), resolutions: ['1k', '2k', '4k'],
    path: '/v1/ai/mystic', statusPath: '/v1/ai/mystic/{id}',
    build: (r) => ({ body: clean({ prompt: r.prompt, aspect_ratio: MYSTIC_RATIOS[r.aspectRatio ?? '1:1'], resolution: r.resolution ?? '2k', model: r.params.style, webhook_url: r.webhookUrl }) }),
  },
  {
    key: 'mystic-structure', name: 'Mystic (structure reference)', type: 'IMAGE_TO_IMAGE', description: 'Mystic guided by the structure of a reference image.', defaultCredits: 60, maxOutputs: 1, requiresReferenceImage: true, docsVerified: false,
    aspectRatios: Object.keys(MYSTIC_RATIOS), resolutions: ['1k', '2k', '4k'],
    path: '/v1/ai/mystic', statusPath: '/v1/ai/mystic/{id}',
    build: (r) => ({ body: clean({ prompt: r.prompt, structure_reference: img(r), structure_strength: r.params.strength ?? 50, aspect_ratio: MYSTIC_RATIOS[r.aspectRatio ?? '1:1'], resolution: r.resolution ?? '2k', webhook_url: r.webhookUrl }) }),
  },
  {
    key: 'flux-dev', name: 'Flux Dev', type: 'TEXT_TO_IMAGE', description: 'Fast general-purpose text-to-image.', defaultCredits: 15, maxOutputs: 1, requiresReferenceImage: false, docsVerified: false,
    aspectRatios: Object.keys(MYSTIC_RATIOS),
    path: '/v1/ai/text-to-image/flux-dev', statusPath: '/v1/ai/text-to-image/flux-dev/{id}',
    build: (r) => ({ body: clean({ prompt: r.prompt, aspect_ratio: MYSTIC_RATIOS[r.aspectRatio ?? '1:1'], webhook_url: r.webhookUrl }) }),
  },
  {
    key: 'upscaler-creative', name: 'Upscaler Creative', type: 'UPSCALE', description: 'Creative upscaling (2x–16x) that adds detail guided by an optional prompt.', defaultCredits: 80, maxOutputs: 1, requiresReferenceImage: true, docsVerified: true,
    resolutions: ['2x', '4x', '8x', '16x'],
    path: '/v1/ai/image-upscaler', statusPath: '/v1/ai/image-upscaler/{id}',
    build: (r) => ({ body: clean({ image: img(r), scale_factor: r.resolution ?? '2x', prompt: r.prompt, optimized_for: r.params.optimizedFor, creativity: r.params.creativity, webhook_url: r.webhookUrl }) }),
  },
  {
    key: 'upscaler-precision-v2', name: 'Upscaler Precision V2', type: 'UPSCALE', description: 'Faithful upscaling that preserves the original image.', defaultCredits: 60, maxOutputs: 1, requiresReferenceImage: true, docsVerified: true,
    resolutions: ['2x', '4x'],
    path: '/v1/ai/image-upscaler-precision-v2', statusPath: '/v1/ai/image-upscaler-precision-v2/{id}',
    build: (r) => ({ body: clean({ image: img(r), scale_factor: Number(String(r.resolution ?? '2x').replace('x', '')), webhook_url: r.webhookUrl }) }),
  },
  {
    key: 'remove-background', name: 'Remove Background', type: 'REMOVE_BACKGROUND', description: 'Removes the background from an image.', defaultCredits: 5, maxOutputs: 1, requiresReferenceImage: true, docsVerified: false,
    path: '/v1/ai/beta/remove-background',
    build: (r) => ({ body: { image_url: String(r.params.imageUrl ?? '') }, form: true }),
  },
  {
    key: 'image-expand-flux-pro', name: 'Image Expand (Flux Pro)', type: 'EXPAND', description: 'Outpaints an image beyond its borders.', defaultCredits: 30, maxOutputs: 1, requiresReferenceImage: true, docsVerified: false,
    path: '/v1/ai/image-expand/flux-pro', statusPath: '/v1/ai/image-expand/flux-pro/{id}',
    build: (r) => ({ body: clean({ image: img(r), prompt: r.prompt, left: r.params.left ?? 0, right: r.params.right ?? 0, top: r.params.top ?? 0, bottom: r.params.bottom ?? 0, webhook_url: r.webhookUrl }) }),
  },
  {
    key: 'kling-v2-1-std', name: 'Kling 2.1 Standard', type: 'IMAGE_TO_VIDEO', description: 'Image-to-video, 5 or 10 seconds.', defaultCredits: 400, maxOutputs: 1, requiresReferenceImage: true, docsVerified: false,
    resolutions: ['5', '10'],
    path: '/v1/ai/image-to-video/kling-v2-1-std', statusPath: '/v1/ai/image-to-video/kling-v2-1/{id}',
    build: (r) => ({ body: clean({ image: img(r), prompt: r.prompt, duration: String(r.resolution ?? '5'), webhook_url: r.webhookUrl }) }),
  },
  {
    key: 'improve-prompt', name: 'Improve Prompt', type: 'PROMPT_ENHANCE', description: 'Rewrites a prompt for better generation results.', defaultCredits: 1, maxOutputs: 1, requiresReferenceImage: false, docsVerified: false,
    path: '/v1/ai/improve-prompt', statusPath: '/v1/ai/improve-prompt/{id}',
    build: (r) => ({ body: clean({ prompt: r.prompt, type: r.params.target ?? 'image', webhook_url: r.webhookUrl }) }),
  },
];

const STATE: Record<string, TaskState> = { CREATED: 'PENDING', PENDING: 'PENDING', IN_PROGRESS: 'PROCESSING', PROCESSING: 'PROCESSING', COMPLETED: 'COMPLETED', FAILED: 'FAILED', ERROR: 'FAILED' };

/** Magnific AI generation and enhancement through the unified Magnific API. */
export class MagnificAiAdapter implements ProviderAdapter {
  readonly key = 'magnific';
  readonly isMock = false;

  constructor(private readonly client: ClientFactory) {}

  capabilities(): CapabilityMap {
    return {
      ...NO_CAPABILITIES, verifyConnection: 'supported', authentication: 'supported', aiImage: 'supported', aiVideo: 'supported', upscale: 'supported', removeBackground: 'supported',
      imageExpand: 'supported', promptEnhance: 'supported', webhooks: 'supported', licenseInfo: 'supported', usageTracking: 'manual', creditBalance: 'manual',
      // No documented cancel endpoint and no confirmed text-to-video / free-form edit endpoint: reported as unsupported rather than assumed.
      cancellation: 'unsupported', imageEdit: 'unsupported',
    };
  }

  async verifyConnection(ctx: AdapterContext): Promise<VerifyResult> {
    if (!ctx.credentials.apiKey) return { status: 'CONFIGURATION_REQUIRED', message: 'Enter the API key from the Magnific developer dashboard.', capabilities: this.capabilities() };
    try {
      // Listing previous Mystic tasks is a read-only, zero-cost call that proves the key is valid for the AI API.
      const aiConfirmed = await this.client(ctx).get('/v1/ai/mystic', undefined, 'verify').then(() => true, (err: ProviderError) => {
        // The provider documents 404 as "path does not exist, or no task was found": an account without tasks is not a failure.
        if (err.status !== 'NOT_FOUND') throw err;
        return false;
      });
      // 404 alone does not prove the key, so confirm it with the call the provider's authentication guide uses.
      if (!aiConfirmed) await this.client(ctx).get('/v1/resources', { term: 'office', limit: 1, page: 1 }, 'verify');
      return {
        status: 'CONNECTED',
        message: `${aiConfirmed ? 'API key accepted for the AI API.' : 'API key accepted. The provider returned no previous AI tasks, so AI access will be confirmed by the first generation.'} Each generation consumes credits from the provider account; the API does not expose the remaining balance, so record it manually under Reconciliation.`,
        capabilities: this.capabilities(),
      };
    } catch (err) {
      const e = err as ProviderError;
      const status = ['INVALID_CREDENTIALS', 'INSUFFICIENT_PERMISSIONS', 'RATE_LIMITED', 'DISCONNECTED'].includes(e.status) ? (e.status as VerifyResult['status']) : 'DISCONNECTED';
      return { status, message: e.message, capabilities: this.capabilities() };
    }
  }

  models(): ModelInfo[] {
    return MAGNIFIC_CATALOG.map(({ path: _p, statusPath: _s, build: _b, ...info }) => info);
  }

  private entry(model: string, type?: GenerationType): CatalogEntry {
    const entry = MAGNIFIC_CATALOG.find((m) => m.key === model);
    if (!entry || (type && entry.type !== type)) throw new ProviderError('UNSUPPORTED', `Model "${model}" is not available for this operation`);
    return entry;
  }

  estimateDownloadCredits(): number {
    return 0;
  }

  estimateGenerationCredits(ctx: AdapterContext, model: string, numOutputs: number) {
    return (ctx.creditRules.models?.[model] ?? this.entry(model).defaultCredits) * Math.max(1, numOutputs);
  }

  licenseInfo(): LicenseInfo {
    return {
      type: 'AI-generated output',
      summary: 'Outputs are generated for the organisation under the Magnific API terms. Review outputs for third-party rights (trademarks, likenesses) before publication.',
      url: 'https://www.magnific.com/legal/api-services',
      attributionRequired: false,
    };
  }

  restrictions(): string[] {
    return [
      'Do not submit confidential client data, personal data or third-party copyrighted material as prompts or reference images.',
      'Do not generate content depicting real people, trademarks or regulated financial claims without Compliance approval.',
      'Every generation consumes paid provider credits — failed prompts are not retried automatically.',
    ];
  }

  async generate(ctx: AdapterContext, request: GenerateRequest): Promise<TaskResult> {
    const entry = this.entry(request.model, request.type);
    const { body, form } = entry.build(request);
    const res = await this.client(ctx).post<any>(entry.path, body, `generate:${entry.key}`, form);
    return this.mapTask(res, !entry.statusPath);
  }

  async getTask(ctx: AdapterContext, _type: GenerationType, model: string, taskId: string): Promise<TaskResult> {
    const entry = this.entry(model);
    if (!entry.statusPath) throw new ProviderError('UNSUPPORTED', 'This model returns its result synchronously');
    const res = await this.client(ctx).get<any>(entry.statusPath.replace('{id}', encodeURIComponent(taskId)), undefined, `status:${entry.key}`);
    return this.mapTask(res, false);
  }

  private mapTask(res: any, synchronous: boolean): TaskResult {
    const d = res?.data ?? res ?? {};
    const urls: string[] = (Array.isArray(d.generated) ? d.generated : [d.url, d.high_resolution]).filter((u: unknown) => typeof u === 'string' && u.startsWith('https://'));
    const text = typeof d.generated?.[0] === 'string' && !d.generated[0].startsWith('http') ? d.generated[0] : undefined;
    const state: TaskState = synchronous ? (urls.length ? 'COMPLETED' : 'FAILED') : STATE[String(d.status ?? '').toUpperCase()] ?? 'PROCESSING';
    return {
      taskId: String(d.task_id ?? d.id ?? `sync-${Date.now()}`),
      state,
      outputs: text ? [{ text }] : synchronous ? urls.slice(0, 1).map((url) => ({ url })) : urls.map((url) => ({ url })),
      error: state === 'FAILED' ? String(d.error ?? d.message ?? 'The provider reported a failure') : undefined,
    };
  }
}
