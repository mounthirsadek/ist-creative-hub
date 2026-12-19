import { GenerationType } from '@prisma/client';

/**
 * Standard provider adapter contract. Every provider implements the subset it genuinely supports and
 * declares the rest as `unsupported` or `manual` — callers must check `capabilities()` and never assume.
 */
export type CapabilityState = 'supported' | 'unsupported' | 'manual';

export const CAPABILITY_KEYS = [
  'verifyConnection', 'authentication', 'search', 'resourceDetails', 'previews', 'download', 'aiImage', 'aiVideo', 'upscale',
  'removeBackground', 'imageExpand', 'imageEdit', 'promptEnhance', 'creditBalance', 'usageTracking', 'licenseInfo', 'webhooks', 'cancellation',
] as const;
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];
export type CapabilityMap = Record<CapabilityKey, CapabilityState>;

export const NO_CAPABILITIES: CapabilityMap = Object.fromEntries(CAPABILITY_KEYS.map((k) => [k, 'unsupported'])) as CapabilityMap;

export type ConnectionStatusCode = 'CONNECTED' | 'DISCONNECTED' | 'EXPIRED' | 'INVALID_CREDENTIALS' | 'INSUFFICIENT_PERMISSIONS' | 'RATE_LIMITED' | 'MANUAL_WORKFLOW' | 'CONFIGURATION_REQUIRED';

export interface AdapterContext {
  credentials: Record<string, string>;
  baseUrl?: string;
  /** Per-connection credit rules: `{ download: { default: 1, video: 5 }, models: { mystic: 50 } }`. */
  creditRules: CreditRules;
}

export interface CreditRules {
  download?: Record<string, number>;
  models?: Record<string, number>;
}

export interface VerifyResult {
  status: ConnectionStatusCode;
  message: string;
  capabilities: CapabilityMap;
  /** Only facts actually returned by the provider. Never invented. */
  account?: Record<string, unknown>;
}

export interface SearchQuery {
  term: string;
  page: number;
  limit: number;
  type?: string; // photo | vector | psd | template | icon | video
  orientation?: string; // landscape | portrait | square | panoramic
  license?: 'free' | 'premium';
  order?: 'relevance' | 'recent';
}

export interface ResourceSummary {
  providerKey: string;
  id: string;
  title: string;
  type: string;
  previewUrl: string | null;
  sourceUrl: string;
  premium: boolean | null;
  orientation?: string | null;
  author?: string | null;
  formats?: string[];
  isMock?: boolean;
}

export interface ResourceDetail extends ResourceSummary {
  description?: string | null;
  width?: number | null;
  height?: number | null;
  license: LicenseInfo;
  restrictions: string[];
}

export interface LicenseInfo {
  type: string;
  summary: string;
  url: string;
  attributionRequired: boolean | null;
}

export interface SearchResult {
  items: ResourceSummary[];
  page: number;
  total: number | null;
  totalPages: number | null;
}

export interface DownloadTicket {
  /** Short-lived provider URL handed to the employee. It is never stored or cached. */
  url: string;
  fileName?: string;
  format?: string;
  sizeBytes?: number;
  providerReference?: string;
}

export interface GenerateRequest {
  type: GenerationType;
  model: string;
  prompt?: string;
  aspectRatio?: string;
  resolution?: string;
  numOutputs: number;
  /** Reference images loaded from our own storage (never fetched from arbitrary user URLs). */
  referenceImages: { base64: string; mimeType: string }[];
  params: Record<string, unknown>;
  webhookUrl?: string;
}

export type TaskState = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface TaskResult {
  taskId: string;
  state: TaskState;
  progress?: number;
  /** Provider URLs or inline data of the generated outputs. */
  outputs?: { url?: string; dataBase64?: string; text?: string; mimeType?: string }[];
  error?: string;
  /** Credits the provider reports as consumed, when the API returns it. Undefined = unknown. */
  providerCredits?: number;
}

export interface ModelInfo {
  key: string;
  name: string;
  type: GenerationType;
  description: string;
  /** Default internal credit estimate per output. Admins override per connection. Not a provider price. */
  defaultCredits: number;
  aspectRatios?: string[];
  resolutions?: string[];
  maxOutputs: number;
  requiresReferenceImage: boolean;
  /** Whether the endpoint path was confirmed against the official API reference when this adapter was written. */
  docsVerified: boolean;
}

export class ProviderError extends Error {
  constructor(
    public readonly status: ConnectionStatusCode | 'PROVIDER_ERROR' | 'UNSUPPORTED' | 'NOT_FOUND' | 'BAD_REQUEST',
    message: string,
    public readonly httpStatus?: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export interface ProviderAdapter {
  readonly key: string;
  readonly isMock: boolean;
  capabilities(): CapabilityMap;
  verifyConnection(ctx: AdapterContext): Promise<VerifyResult>;
  models(): ModelInfo[];
  /** Internal credit ESTIMATE for an action, from the connection's credit rules. */
  estimateDownloadCredits(ctx: AdapterContext, resourceType?: string): number;
  estimateGenerationCredits(ctx: AdapterContext, model: string, numOutputs: number): number;
  licenseInfo(resourceType?: string, premium?: boolean | null): LicenseInfo;
  restrictions(): string[];
  /** Validates a provider URL / id pair for manual workflows. */
  parseResourceUrl?(url: string): { resourceId: string; title: string; canonicalUrl: string; type?: string };
  search?(ctx: AdapterContext, query: SearchQuery): Promise<SearchResult>;
  getResource?(ctx: AdapterContext, id: string, type?: string): Promise<ResourceDetail>;
  getDownload?(ctx: AdapterContext, id: string, opts: { type?: string; format?: string }): Promise<DownloadTicket>;
  generate?(ctx: AdapterContext, request: GenerateRequest): Promise<TaskResult>;
  getTask?(ctx: AdapterContext, type: GenerationType, model: string, taskId: string): Promise<TaskResult>;
}
