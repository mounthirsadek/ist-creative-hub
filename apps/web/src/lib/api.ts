/**
 * API client for IST Creative Hub.
 *
 *  - The access token lives ONLY in memory (never localStorage / sessionStorage).
 *  - The refresh token is an httpOnly cookie scoped to /api/v1/auth; `refresh()` rotates it.
 *  - Every request carries `X-Requested-With: ich-web` (CSRF defence expected by the API).
 *  - On 401 the client refreshes once (single-flight, shared by concurrent requests) and retries.
 */

export const API_PREFIX = '/api/v1';
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_VALUE = 'ich-web';

export interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: unknown; requestId?: string };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;
  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: QueryParams;
  body?: unknown;
  /** Sent as the `Idempotency-Key` header. Reuse the same key when retrying the same user intent. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Skip the Authorization header and the 401→refresh→retry cycle (login, refresh, public endpoints). */
  anonymous?: boolean;
  /** Return the raw Response (file exports). */
  raw?: boolean;
}

export interface Tokens {
  accessToken: string;
  expiresIn: number;
}

export interface ApiClientConfig {
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Called when the session can no longer be refreshed. */
  onSessionExpired?: () => void;
}

export function buildQuery(query?: QueryParams): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

async function parseError(res: Response): Promise<ApiError> {
  let body: ApiErrorBody | undefined;
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    body = undefined;
  }
  const e = body?.error;
  const fallback = res.status === 429 ? 'Too many requests. Please wait a moment and try again.' : res.status >= 500 ? 'The service is temporarily unavailable.' : `Request failed (${res.status})`;
  return new ApiError(res.status, e?.code ?? (res.status === 429 ? 'RATE_LIMITED' : `HTTP_${res.status}`), e?.message ?? fallback, e?.details, e?.requestId ?? res.headers.get('x-request-id') ?? undefined);
}

export function createApiClient(config: ApiClientConfig = {}) {
  const baseUrl = config.baseUrl ?? API_PREFIX;
  const doFetch: typeof fetch = (...args) => (config.fetch ?? globalThis.fetch)(...args);
  let accessToken: string | null = null;
  let refreshing: Promise<boolean> | null = null;
  let onSessionExpired = config.onSessionExpired;

  function send(path: string, opts: RequestOptions): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json', [CSRF_HEADER]: CSRF_VALUE });
    if (!opts.anonymous && accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    if (opts.idempotencyKey) headers.set('Idempotency-Key', opts.idempotencyKey);
    let body: BodyInit | undefined;
    if (opts.body instanceof FormData) body = opts.body;
    else if (opts.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(opts.body);
    }
    return doFetch(`${baseUrl}${path}${buildQuery(opts.query)}`, { method: opts.method ?? 'GET', headers, body, credentials: 'same-origin', signal: opts.signal, cache: 'no-store' });
  }

  /** Rotates the refresh cookie and stores the new access token in memory. Single-flight. */
  function refresh(): Promise<boolean> {
    refreshing ??= (async () => {
      try {
        const res = await send('/auth/refresh', { method: 'POST', anonymous: true });
        if (!res.ok) {
          accessToken = null;
          return false;
        }
        const tokens = (await res.json()) as Tokens;
        accessToken = tokens.accessToken;
        return true;
      } catch {
        return false;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function request<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
    let res = await send(path, opts);
    if (res.status === 401 && !opts.anonymous) {
      const ok = await refresh();
      if (ok) res = await send(path, opts);
      else {
        onSessionExpired?.();
        throw await parseError(res);
      }
      if (res.status === 401) onSessionExpired?.();
    }
    if (!res.ok) throw await parseError(res);
    if (opts.raw) return res as unknown as T;
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    request,
    refresh,
    get: <T = unknown>(path: string, query?: QueryParams, signal?: AbortSignal) => request<T>(path, { query, signal }),
    post: <T = unknown>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) => request<T>(path, { ...opts, method: 'POST', body: body ?? {} }),
    put: <T = unknown>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: body ?? {} }),
    patch: <T = unknown>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: body ?? {} }),
    delete: <T = unknown>(path: string) => request<T>(path, { method: 'DELETE' }),
    /** Multipart upload (the browser sets the boundary). */
    upload: <T = unknown>(path: string, form: FormData) => request<T>(path, { method: 'POST', body: form }),
    /** Authenticated file download (report exports). Returns the blob and the server-suggested file name. */
    async download(path: string, query?: QueryParams): Promise<{ blob: Blob; fileName: string | null }> {
      const res = await request<Response>(path, { query, raw: true });
      const disposition = res.headers.get('content-disposition') ?? '';
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      return { blob: await res.blob(), fileName: match?.[1] ?? null };
    },
    setAccessToken(token: string | null) {
      accessToken = token;
    },
    hasAccessToken: () => accessToken !== null,
    setOnSessionExpired(fn: (() => void) | undefined) {
      onSessionExpired = fn;
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Singleton used by the browser application. */
export const api = createApiClient();

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function errorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (err instanceof ApiError) {
    if (Array.isArray(err.details) && err.details.length && err.details.every((d) => typeof d === 'string')) return `${err.message}: ${(err.details as string[]).join('; ')}`;
    return err.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export interface Paged<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}
