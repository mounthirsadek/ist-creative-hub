import { describe, expect, it, vi } from 'vitest';
import { ApiError, buildQuery, createApiClient, errorMessage } from './api';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function harness(handler: Handler) {
  const calls: { url: string; init: RequestInit; headers: Headers }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const i = init ?? {};
    calls.push({ url, init: i, headers: new Headers(i.headers) });
    return handler(url, i);
  });
  const onSessionExpired = vi.fn();
  const client = createApiClient({ fetch: fetchMock as unknown as typeof fetch, onSessionExpired });
  return { client, calls, onSessionExpired };
}

describe('api client', () => {
  it('sends the CSRF header and bearer token on every request', async () => {
    const { client, calls } = harness(() => json(200, { ok: true }));
    client.setAccessToken('tok-1');
    await client.get('/users', { page: 2, q: '', skip: undefined });
    await client.post('/projects', { name: 'x' });
    expect(calls[0]?.url).toBe('/api/v1/users?page=2');
    for (const c of calls) {
      expect(c.headers.get('X-Requested-With')).toBe('ich-web');
      expect(c.headers.get('Authorization')).toBe('Bearer tok-1');
      expect(c.init.credentials).toBe('same-origin');
    }
    expect(calls[1]?.init.method).toBe('POST');
    expect(calls[1]?.headers.get('Content-Type')).toBe('application/json');
  });

  it('refreshes once on 401 and retries the original request with the new token', async () => {
    let fresh = false;
    const { client, calls, onSessionExpired } = harness((url) => {
      if (url.endsWith('/auth/refresh')) {
        fresh = true;
        return json(200, { accessToken: 'tok-2', expiresIn: 900 });
      }
      return fresh ? json(200, { id: 'me' }) : json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } });
    });
    client.setAccessToken('tok-1');
    await expect(client.get('/auth/me')).resolves.toEqual({ id: 'me' });
    expect(calls.map((c) => c.url)).toEqual(['/api/v1/auth/me', '/api/v1/auth/refresh', '/api/v1/auth/me']);
    expect(calls[1]?.headers.get('Authorization')).toBeNull();
    expect(calls[1]?.headers.get('X-Requested-With')).toBe('ich-web');
    expect(calls[2]?.headers.get('Authorization')).toBe('Bearer tok-2');
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('shares a single refresh between concurrent 401s', async () => {
    let fresh = false;
    const { client, calls } = harness(async (url) => {
      if (url.endsWith('/auth/refresh')) {
        await new Promise((r) => setTimeout(r, 5));
        fresh = true;
        return json(200, { accessToken: 'tok-2', expiresIn: 900 });
      }
      return fresh ? json(200, {}) : json(401, {});
    });
    client.setAccessToken('old');
    await Promise.all([client.get('/a'), client.get('/b'), client.get('/c')]);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('gives up when the refresh fails: no retry loop, session-expired callback, token cleared', async () => {
    const { client, calls, onSessionExpired } = harness((url) => (url.endsWith('/auth/refresh') ? json(401, { error: { code: 'REFRESH_INVALID', message: 'no' } }) : json(401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in again' } })));
    client.setAccessToken('tok-1');
    const err = await client.get('/auth/me').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect((err as ApiError).code).toBe('UNAUTHENTICATED');
    expect(calls).toHaveLength(2);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(client.hasAccessToken()).toBe(false);
  });

  it('retries only once when the retried request is still unauthorised', async () => {
    const { client, calls, onSessionExpired } = harness((url) => (url.endsWith('/auth/refresh') ? json(200, { accessToken: 't', expiresIn: 1 }) : json(401, {})));
    await expect(client.get('/x')).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(3);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('does not refresh for anonymous requests (login)', async () => {
    const { client, calls } = harness(() => json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }));
    await expect(client.post('/auth/login', { email: 'a', password: 'b' }, { anonymous: true })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(calls).toHaveLength(1);
  });

  it('reuses the same Idempotency-Key when a request is retried after a refresh', async () => {
    let fresh = false;
    const { client, calls } = harness((url) => {
      if (url.endsWith('/auth/refresh')) {
        fresh = true;
        return json(200, { accessToken: 'n', expiresIn: 1 });
      }
      return fresh ? json(201, { id: 'd1' }) : json(401, {});
    });
    await client.post('/downloads', { providerKey: 'freepik' }, { idempotencyKey: 'key-12345678' });
    const posts = calls.filter((c) => c.url.endsWith('/downloads'));
    expect(posts).toHaveLength(2);
    expect(posts.map((c) => c.headers.get('Idempotency-Key'))).toEqual(['key-12345678', 'key-12345678']);
  });

  it('maps API error envelopes, 204 responses and rate limits', async () => {
    const { client } = harness((url) => {
      if (url.endsWith('/gone')) return new Response(null, { status: 204 });
      if (url.endsWith('/limited')) return new Response('nope', { status: 429 });
      return json(428, { error: { code: 'POLICY_ACK_REQUIRED', message: 'Accept the policy', details: { policies: [{ id: 'p1' }] }, requestId: 'req-1' } });
    });
    await expect(client.delete('/gone')).resolves.toBeUndefined();
    await expect(client.get('/limited')).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    const err = (await client.post('/downloads').catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('POLICY_ACK_REQUIRED');
    expect(err.requestId).toBe('req-1');
    expect(err.details).toEqual({ policies: [{ id: 'p1' }] });
  });

  it('buildQuery drops empty values; errorMessage joins validation details', () => {
    expect(buildQuery({ a: 1, b: '', c: null, d: undefined, e: false, f: 'x y' })).toBe('?a=1&e=false&f=x+y');
    expect(buildQuery()).toBe('');
    expect(errorMessage(new ApiError(400, 'VALIDATION', 'Validation failed', ['name is required', 'code too long']))).toBe('Validation failed: name is required; code too long');
    expect(errorMessage('weird', 'fallback')).toBe('fallback');
  });
});
