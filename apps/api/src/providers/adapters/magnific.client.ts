import { providerCalls } from '../../common/metrics';
import { ProviderError } from '../provider.types';

export interface MagnificClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  /** Send the pre-rebrand `x-freepik-api-key` header instead (keys issued before the Magnific rename). */
  legacyHeader?: boolean;
  providerLabel: string;
  fetchImpl?: typeof fetch;
}

/**
 * Minimal HTTP client for the unified Magnific API (formerly the Freepik API): one key, one host
 * (`api.magnific.com`; `api.freepik.com` remains an alias), `x-magnific-api-key` header.
 *
 * Safety rules encoded here:
 *  - The API key is only ever attached server-side and never logged.
 *  - GETs are retried once on network errors / 5xx. POSTs are NEVER retried automatically, because a retried
 *    POST can start (and bill) a second generation.
 *  - 401 / 403 / 429 are mapped to connection statuses so the UI can show an accurate state.
 */
export class MagnificClient {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: MagnificClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** `retries` must be 0 for GETs that have side effects on the provider side (e.g. issuing a download). */
  get<T>(path: string, query?: Record<string, string | number | undefined>, operation = 'get', retries = 1): Promise<T> {
    return this.request<T>('GET', path, { query, operation, retries });
  }

  post<T>(path: string, body: unknown, operation = 'post', form = false): Promise<T> {
    return this.request<T>('POST', path, { body, operation, retries: 0, form });
  }

  private async request<T>(method: string, path: string, o: { query?: Record<string, string | number | undefined>; body?: unknown; operation: string; retries: number; form?: boolean }): Promise<T> {
    const url = new URL(this.opts.baseUrl.replace(/\/$/, '') + path);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: 'application/json', [this.opts.legacyHeader ? 'x-freepik-api-key' : 'x-magnific-api-key']: this.opts.apiKey };
    let body: string | undefined;
    if (o.body !== undefined) {
      headers['content-type'] = o.form ? 'application/x-www-form-urlencoded' : 'application/json';
      body = o.form ? new URLSearchParams(o.body as Record<string, string>).toString() : JSON.stringify(o.body);
    }
    let lastError: ProviderError | undefined;
    for (let attempt = 0; attempt <= o.retries; attempt++) {
      try {
        const res = await this.fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(this.opts.timeoutMs) });
        if (res.ok) {
          providerCalls.inc({ provider: this.opts.providerLabel, operation: o.operation, outcome: 'ok' });
          return (await res.json()) as T;
        }
        const text = (await res.text()).slice(0, 500);
        let message = text;
        try {
          const j = JSON.parse(text);
          message = j.message ?? j.error?.message ?? j.error ?? text;
        } catch { /* plain text body */ }
        lastError = this.mapError(res.status, String(message), Number(res.headers.get('retry-after')) || undefined);
        if (res.status < 500) break;
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        lastError = new ProviderError('DISCONNECTED', `Provider is unreachable: ${(err as Error).name === 'TimeoutError' ? 'request timed out' : (err as Error).message}`);
      }
    }
    providerCalls.inc({ provider: this.opts.providerLabel, operation: o.operation, outcome: lastError!.status });
    throw lastError!;
  }

  private mapError(status: number, message: string, retryAfter?: number): ProviderError {
    if (status === 401) return new ProviderError('INVALID_CREDENTIALS', 'The provider rejected the API key', status);
    if (status === 403) return new ProviderError('INSUFFICIENT_PERMISSIONS', `The API key is not entitled to this operation: ${message}`, status);
    if (status === 402) return new ProviderError('INSUFFICIENT_PERMISSIONS', `The provider account has insufficient credits or no active plan: ${message}`, status);
    if (status === 404) return new ProviderError('NOT_FOUND', 'The provider could not find this resource', status);
    if (status === 429) return new ProviderError('RATE_LIMITED', 'Provider rate limit reached. Try again shortly.', status, retryAfter);
    if (status >= 400 && status < 500) return new ProviderError('BAD_REQUEST', `The provider rejected the request: ${message}`, status);
    return new ProviderError('PROVIDER_ERROR', `Provider error (${status})`, status);
  }
}
