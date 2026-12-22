import { ProviderError } from '../provider.types';
import { EnvatoElementsAdapter } from './envato-elements.adapter';
import { FreepikStockAdapter } from './freepik-stock.adapter';
import { MagnificAiAdapter } from './magnific-ai.adapter';
import { MagnificClient } from './magnific.client';

/** All provider HTTP is replaced by a scripted fetch — these tests can never reach a real provider or incur charges. */
function scripted(responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: URL | string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected extra provider call');
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const client = (fetchImpl: typeof fetch, legacyHeader = false) => new MagnificClient({ apiKey: 'test-key', baseUrl: 'https://api.magnific.com', timeoutMs: 1000, providerLabel: 'test', fetchImpl, legacyHeader });
const ctx = { credentials: { apiKey: 'test-key' }, creditRules: {} };

describe('MagnificClient', () => {
  it('sends the API key in the x-magnific-api-key header (or the legacy header when configured)', async () => {
    const a = scripted([json({ ok: true })]);
    await client(a.fetchImpl).get('/v1/resources', { term: 'x' });
    expect((a.calls[0].init.headers as Record<string, string>)['x-magnific-api-key']).toBe('test-key');
    expect(a.calls[0].url).toBe('https://api.magnific.com/v1/resources?term=x');
    const b = scripted([json({ ok: true })]);
    await client(b.fetchImpl, true).get('/v1/resources');
    expect((b.calls[0].init.headers as Record<string, string>)['x-freepik-api-key']).toBe('test-key');
    expect((b.calls[0].init.headers as Record<string, string>)['x-magnific-api-key']).toBeUndefined();
  });

  it('retries an idempotent GET once on a 5xx or network error', async () => {
    const a = scripted([json({}, 503), json({ data: [1] })]);
    await expect(client(a.fetchImpl).get('/v1/resources')).resolves.toEqual({ data: [1] });
    expect(a.calls).toHaveLength(2);
    const b = scripted([new Error('socket hang up'), new Error('socket hang up')]);
    await expect(client(b.fetchImpl).get('/v1/resources')).rejects.toMatchObject({ status: 'DISCONNECTED' });
    expect(b.calls).toHaveLength(2);
  });

  it('NEVER retries a POST — a retried generation could be billed twice', async () => {
    const a = scripted([json({}, 503), json({ data: { task_id: 'second' } })]);
    await expect(client(a.fetchImpl).post('/v1/ai/mystic', { prompt: 'x' })).rejects.toMatchObject({ status: 'PROVIDER_ERROR' });
    expect(a.calls).toHaveLength(1);
    const b = scripted([new Error('timeout'), json({})]);
    await expect(client(b.fetchImpl).post('/v1/ai/mystic', { prompt: 'x' })).rejects.toBeInstanceOf(ProviderError);
    expect(b.calls).toHaveLength(1);
  });

  it('does not retry 4xx responses and maps them to connection statuses', async () => {
    for (const [status, expected] of [[401, 'INVALID_CREDENTIALS'], [403, 'INSUFFICIENT_PERMISSIONS'], [402, 'INSUFFICIENT_PERMISSIONS'], [404, 'NOT_FOUND'], [422, 'BAD_REQUEST']] as const) {
      const s = scripted([json({ message: 'nope' }, status), json({})]);
      await expect(client(s.fetchImpl).get('/v1/x')).rejects.toMatchObject({ status: expected, httpStatus: status });
      expect(s.calls).toHaveLength(1);
    }
    const rl = scripted([json({ message: 'slow down' }, 429, { 'retry-after': '17' })]);
    await expect(client(rl.fetchImpl).get('/v1/x')).rejects.toMatchObject({ status: 'RATE_LIMITED', retryAfterSeconds: 17 });
  });

  it('never leaks the API key in error messages', async () => {
    const s = scripted([json({ message: 'bad key test-key?' }, 401)]);
    const err = (await client(s.fetchImpl).get('/v1/x').catch((e) => e)) as Error;
    expect(String(err.message)).not.toContain('test-key');
  });
});

describe('FreepikStockAdapter (documented endpoints, mocked HTTP)', () => {
  const adapter = (fetchImpl: typeof fetch) => new FreepikStockAdapter(() => client(fetchImpl));

  it('maps search results', async () => {
    const s = scripted([json({ data: [{ id: 1, title: 'Skyline', url: 'https://www.freepik.com/x', image: { type: 'photo', orientation: 'horizontal', source: { url: 'https://img.freepik.com/a.jpg' } }, licenses: [{ type: 'premium' }], author: { name: 'A' } }, { id: 2, title: 'Odd', image: { source: { url: 'http://insecure/a.jpg' } } }], meta: { current_page: 1, last_page: 9, total: 200 } })]);
    const res = await adapter(s.fetchImpl).search!(ctx, { term: 'skyline', page: 1, limit: 24, type: 'photo', orientation: 'landscape' } as any);
    expect(s.calls[0].url).toContain('/v1/resources?term=skyline');
    expect(s.calls[0].url).toContain('filters%5Bcontent_type%5D%5Bphoto%5D=1');
    expect(res.items[0]).toMatchObject({ id: '1', title: 'Skyline', premium: true, previewUrl: 'https://img.freepik.com/a.jpg', providerKey: 'freepik' });
    expect(res.items[1].previewUrl).toBe('https://insecure/a.jpg');
    expect(res.totalPages).toBe(9);
  });

  it('takes the detail preview from preview.url, but not when it is a web page', async () => {
    const detail = (url: string) => adapter(scripted([json({ data: { id: 770011, name: 'Bike', type: 'vector', premium: false, preview: { url } } })]).fetchImpl).getResource!(ctx, '770011');
    expect((await detail('https://img.freepik.com/bike_770011.jpg?w=300')).previewUrl).toBe('https://img.freepik.com/bike_770011.jpg?w=300');
    expect((await detail('https://www.freepik.com/free-vector/bike_770011.htm')).previewUrl).toBeNull();
  });

  it('reads the item number from official links and rejects everything else', () => {
    const parse = (u: string) => adapter(scripted([]).fetchImpl).parseResourceUrl!(u);
    expect(parse('https://www.freepik.com/free-photo/white-t-shirts_15667327.htm#fromView=search')).toEqual({ resourceId: '15667327', title: 'white t shirts', canonicalUrl: 'https://www.freepik.com/free-photo/white-t-shirts_15667327.htm', type: undefined });
    expect(parse('https://www.magnific.com/premium-psd/mockup_17860378.htm?x=1')).toMatchObject({ resourceId: '17860378' });
    expect(parse('https://www.freepik.com/free-video/city_1566735')).toMatchObject({ resourceId: '1566735', type: 'video' });
    expect(parse('https://www.freepik.com/free-icon/car_770011.htm')).toMatchObject({ resourceId: '770011', type: 'icon' });
    for (const bad of ['x', 'http://www.freepik.com/free-photo/a_12345.htm', 'https://freepik.com.evil.io/free-photo/a_12345.htm', 'https://evilfreepik.com/free-photo/a_12345.htm', 'https://www.magnific.com/photos/team', 'https://www.magnific.com/12345'])
      expect(() => parse(bad)).toThrow(ProviderError);
  });

  it('upgrades http links from the provider to https and drops other schemes', async () => {
    const item = (url: string) => ({ id: 1, title: 'x', image: { source: { url } } });
    const res = await adapter(scripted([json({ data: [item('http://cdn.example/a.jpg'), item('javascript:alert(1)')] })]).fetchImpl).search!(ctx, { term: 'x', page: 1, limit: 2 } as any);
    expect(res.items.map((r) => r.previewUrl)).toEqual(['https://cdn.example/a.jpg', null]);
    const ticket = await adapter(scripted([json({ data: { url: 'http://cdn.example/a.zip' } })]).fetchImpl).getDownload!(ctx, '1', { type: 'photo' });
    expect(ticket.url).toBe('https://cdn.example/a.zip');
  });

  it('requests a download exactly once — no retry, because each call may consume quota', async () => {
    const s = scripted([json({}, 503), json({ data: { url: 'https://cdn/x.zip' } })]);
    await expect(adapter(s.fetchImpl).getDownload!(ctx, '123', { type: 'photo' })).rejects.toBeInstanceOf(ProviderError);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].url).toBe('https://api.magnific.com/v1/resources/123/download');
  });

  it('uses the format-specific, icon and video download endpoints and rejects non-https URLs', async () => {
    const a = scripted([json({ data: { url: 'https://cdn.example/file.psd', filename: 'file.psd' } })]);
    const t = await adapter(a.fetchImpl).getDownload!(ctx, '9/..', { type: 'psd', format: 'psd' });
    expect(a.calls[0].url).toBe('https://api.magnific.com/v1/resources/9%2F../download/psd'); // id is path-encoded
    expect(t).toMatchObject({ url: 'https://cdn.example/file.psd', fileName: 'file.psd' });
    const b = scripted([json({ data: { url: 'https://cdn.example/i.svg' } })]);
    await adapter(b.fetchImpl).getDownload!(ctx, '5', { type: 'icon', format: 'svg' });
    expect(b.calls[0].url).toBe('https://api.magnific.com/v1/icons/5/download?format=svg');
    const c = scripted([json({ data: { url: 'https://cdn.example/v.mp4' } })]);
    await adapter(c.fetchImpl).getDownload!(ctx, '7', { type: 'video' });
    expect(c.calls[0].url).toBe('https://api.magnific.com/v1/videos/7/download');
    const d = scripted([json({ data: { url: 'javascript:alert(1)' } })]);
    await expect(adapter(d.fetchImpl).getDownload!(ctx, '5', {})).rejects.toMatchObject({ status: 'PROVIDER_ERROR' });
  });

  it('reports connection state from verifyConnection without throwing', async () => {
    expect((await adapter(scripted([]).fetchImpl).verifyConnection({ credentials: {}, creditRules: {} })).status).toBe('CONFIGURATION_REQUIRED');
    expect((await adapter(scripted([json({ message: 'x' }, 401)]).fetchImpl).verifyConnection(ctx)).status).toBe('INVALID_CREDENTIALS');
    expect((await adapter(scripted([json({ data: [] })]).fetchImpl).verifyConnection(ctx)).status).toBe('CONNECTED');
  });

  it('declares only what the API supports', () => {
    const c = adapter(scripted([]).fetchImpl).capabilities();
    expect(c.search).toBe('supported');
    expect(c.download).toBe('supported');
    expect(c.aiImage).toBe('unsupported');
    expect(c.creditBalance).not.toBe('supported'); // no balance endpoint is documented
  });
});

describe('MagnificAiAdapter (documented endpoints, mocked HTTP)', () => {
  const adapter = (fetchImpl: typeof fetch) => new MagnificAiAdapter(() => client(fetchImpl));

  it('verifies a new account whose task list answers 404 by confirming the key on another endpoint', async () => {
    const verify = (...r: Response[]) => adapter(scripted(r).fetchImpl).verifyConnection({ credentials: { apiKey: 'k' }, creditRules: {} });
    expect((await verify(json({ data: [] }))).status).toBe('CONNECTED');
    const fresh = await verify(json({ message: 'Not found' }, 404), json({ data: [] }));
    expect(fresh.status).toBe('CONNECTED');
    expect(fresh.message).toContain('first generation');
    expect((await verify(json({ message: 'Not found' }, 404), json({ message: 'x' }, 401))).status).toBe('INVALID_CREDENTIALS');
    expect((await verify(json({ message: 'Not found' }, 404), json({ message: 'x' }, 404))).status).toBe('DISCONNECTED');
    expect((await verify(json({ message: 'x' }, 401))).status).toBe('INVALID_CREDENTIALS');
  });

  it('submits a Mystic generation with one POST and maps the task', async () => {
    const s = scripted([json({ data: { task_id: 'abc', status: 'CREATED', generated: [] } })]);
    const res = await adapter(s.fetchImpl).generate!(ctx, { type: 'TEXT_TO_IMAGE', model: 'mystic', prompt: 'a harbour', numOutputs: 1, aspectRatio: '16:9', referenceImages: [], params: {} } as any);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].init.method).toBe('POST');
    expect(s.calls[0].url).toBe('https://api.magnific.com/v1/ai/mystic');
    expect(JSON.parse(String(s.calls[0].init.body)).prompt).toBe('a harbour');
    expect(res).toMatchObject({ taskId: 'abc' });
    expect(['PENDING', 'PROCESSING']).toContain(res.state);
  });

  it('polls task status and only accepts https output URLs', async () => {
    const s = scripted([json({ data: { task_id: 'abc', status: 'COMPLETED', generated: ['https://cdn.example/out.png', 'http://insecure/out.png'] } })]);
    const res = await adapter(s.fetchImpl).getTask!(ctx, 'TEXT_TO_IMAGE', 'mystic', 'abc');
    expect(s.calls[0].url).toBe('https://api.magnific.com/v1/ai/mystic/abc');
    expect(res.state).toBe('COMPLETED');
    expect(res.outputs).toEqual([{ url: 'https://cdn.example/out.png' }]);
    const f = scripted([json({ data: { task_id: 'abc', status: 'FAILED' } })]);
    expect((await adapter(f.fetchImpl).getTask!(ctx, 'TEXT_TO_IMAGE', 'mystic', 'abc')).state).toBe('FAILED');
  });

  it('refuses a model used for the wrong operation, and unknown models', async () => {
    const s = scripted([]);
    await expect(adapter(s.fetchImpl).generate!(ctx, { type: 'TEXT_TO_VIDEO', model: 'mystic', prompt: 'x', numOutputs: 1, referenceImages: [], params: {} } as any)).rejects.toMatchObject({ status: 'UNSUPPORTED' });
    await expect(adapter(s.fetchImpl).generate!(ctx, { type: 'TEXT_TO_IMAGE', model: 'nope', prompt: 'x', numOutputs: 1, referenceImages: [], params: {} } as any)).rejects.toMatchObject({ status: 'UNSUPPORTED' });
    expect(s.calls).toHaveLength(0);
  });

  it('only marks models as verified when their endpoint was confirmed in the official documentation', () => {
    const models = adapter(scripted([]).fetchImpl).models();
    const verified = models.filter((m) => m.docsVerified).map((m) => m.key).sort();
    expect(verified).toEqual(['mystic', 'upscaler-creative', 'upscaler-precision-v2']);
    expect(models.some((m) => !m.docsVerified)).toBe(true);
  });

  it('declares cancellation and balance lookup as unsupported; per-connection credit rules override defaults', () => {
    const a = adapter(scripted([]).fetchImpl);
    expect(a.capabilities().cancellation).toBe('unsupported');
    expect(a.capabilities().creditBalance).not.toBe('supported');
    expect(a.estimateGenerationCredits({ credentials: {}, creditRules: { models: { mystic: 77 } } }, 'mystic', 2)).toBe(154);
  });
});

describe('EnvatoElementsAdapter (manual workflow only)', () => {
  const a = new EnvatoElementsAdapter();
  it('exposes no automated capability at all', () => {
    const c = a.capabilities();
    expect(c.download).toBe('manual');
    for (const k of ['search', 'aiImage', 'aiVideo', 'upscale', 'creditBalance'] as const) expect(c[k]).toBe('unsupported');
    expect((a as any).search).toBeUndefined();
    expect((a as any).getDownload).toBeUndefined();
    expect((a as any).generate).toBeUndefined();
  });
  it('verifies as a manual workflow and never asks for credentials', async () => {
    const v = await a.verifyConnection({ credentials: {}, creditRules: {} });
    expect(v.status).toBe('MANUAL_WORKFLOW');
  });
  it('accepts only canonical https item URLs on elements.envato.com', () => {
    expect(a.parseResourceUrl('https://elements.envato.com/corporate-presentation-template-ABC1234?utm=x#frag')).toEqual({ resourceId: 'ABC1234', title: 'Corporate Presentation Template', canonicalUrl: 'https://elements.envato.com/corporate-presentation-template-ABC1234' });
    for (const bad of ['http://elements.envato.com/a-ABC1234', 'https://elements.envato.com.evil.io/a-ABC1234', 'https://evil.io/?u=https://elements.envato.com/a-ABC1234', 'https://elements.envato.com/', 'https://user:pw@themeforest.net/a-ABC1234', 'not a url']) {
      expect(() => a.parseResourceUrl(bad)).toThrow(ProviderError);
    }
  });
});
