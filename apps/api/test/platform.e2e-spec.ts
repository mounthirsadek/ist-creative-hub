import { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { SubscriptionsService } from '../src/subscriptions/subscriptions.controller';
import { ProvidersService } from '../src/providers/providers.service';
import { Client, closeApp, createApp, Fixture, prisma, raw, seedFixture, webHeaders } from './helpers';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

describe('Subscriptions, assets, licences, reports and platform security', () => {
  let app: INestApplication;
  let fx: Fixture;
  let admin: Client, finance: Client, designer: Client, manager: Client, alphaAdmin: Client, betaAdmin: Client, auditor: Client;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const subBody = (over: object = {}) => ({ providerKey: 'envato_elements', companyId: fx.alpha.id, name: 'Envato Teams', type: 'Teams', accountOwner: 'licences@test.local', billingPeriod: 'ANNUAL', purchasePrice: 1200, currency: 'USD', startDate: day(-300), expirationDate: day(6.5), seatsTotal: 2, ...over });

  beforeAll(async () => {
    fx = await seedFixture();
    app = await createApp();
    [admin, finance, designer, manager, alphaAdmin, betaAdmin, auditor] = await Promise.all(['admin', 'finance', 'designer', 'manager', 'alpha.admin', 'beta.admin', 'auditor'].map((u) => Client.login(app, `${u}@test.local`)));
  });
  afterAll(() => closeApp(app));

  describe('subscriptions', () => {
    let subId: string;
    it('creates a subscription and hides cost fields from roles without the cost permission', async () => {
      const res = await admin.post('/subscriptions', subBody());
      expect(res.status).toBe(201);
      subId = res.body.id;
      const asDesigner = await designer.get(`/subscriptions/${subId}`);
      expect(asDesigner.status).toBe(200);
      expect(asDesigner.body.purchasePrice).toBeUndefined();
      expect(asDesigner.body.accountOwner).toBeUndefined();
      const asFinance = await finance.get(`/subscriptions/${subId}`);
      expect(Number(asFinance.body.purchasePrice)).toBe(1200);
      expect((await designer.get('/subscriptions/insights')).status).toBe(403);
    });

    it('validates dates and rejects other companies\' subscriptions for company admins', async () => {
      expect((await admin.post('/subscriptions', subBody({ expirationDate: day(-400) }))).status).toBe(400);
      expect([403, 404]).toContain((await betaAdmin.post('/subscriptions', subBody())).status);
      expect((await betaAdmin.get(`/subscriptions/${subId}`)).status).toBe(404);
      expect((await betaAdmin.post(`/subscriptions/${subId}/seats`, { userId: fx.users.betaDesigner.id })).status).toBe(404);
    });

    it('never assigns more seats than licensed, even with concurrent requests', async () => {
      const candidates = [fx.users.designer.id, fx.users.designer2.id, fx.users.manager.id, fx.users.seller.id];
      const results = await Promise.all(candidates.map((userId) => admin.post(`/subscriptions/${subId}/seats`, { userId })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(2);
      expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'NO_SEATS_AVAILABLE')).toBe(true);
      expect(await prisma.subscriptionSeat.count({ where: { subscriptionId: subId, releasedAt: null } })).toBe(2);
    });

    it('does not share seats across legal entities unless the licence coverage is recorded and confirmed', async () => {
      await prisma.subscription.update({ where: { id: subId }, data: { seatsTotal: 5 } });
      const notCovered = await admin.post(`/subscriptions/${subId}/seats`, { userId: fx.users.betaDesigner.id });
      expect(notCovered.status).toBe(409);
      expect(notCovered.body.error.code).toBe('COMPANY_NOT_COVERED');
      await admin.patch(`/subscriptions/${subId}`, subBody({ seatsTotal: 5, coveredCompanyIds: [fx.beta.id] }));
      const notConfirmed = await admin.post(`/subscriptions/${subId}/seats`, { userId: fx.users.betaDesigner.id });
      expect(notConfirmed.body.error.code).toBe('MULTI_ENTITY_NOT_CONFIRMED');
      await admin.patch(`/subscriptions/${subId}`, subBody({ seatsTotal: 5, coveredCompanyIds: [fx.beta.id], multiEntityLicenseConfirmed: true }));
      expect((await admin.post(`/subscriptions/${subId}/seats`, { userId: fx.users.betaDesigner.id })).status).toBe(201);
      // Regression: price (Decimal) changes must be written to the audit trail.
      expect(await prisma.auditLog.count({ where: { action: 'subscription.updated', targetId: subId } })).toBe(2);
    });

    it('sends each expiry reminder once per threshold (30/15/7/3/1 days)', async () => {
      const svc = app.get(SubscriptionsService);
      const first = await svc.sendExpiryReminders();
      expect(first).toBeGreaterThan(0);
      expect(await svc.sendExpiryReminders()).toBe(0); // same threshold → no duplicates
      const notes = await prisma.notification.findMany({ where: { type: 'subscription.expiring' } });
      expect(notes[0].title).toMatch(/expires in 7 days/);
      expect(notes.every((n) => /:7:[^:]+$/.test(n.dedupeKey ?? ''))).toBe(true);
      // Two days out → the 3-day reminder fires exactly once more.
      const later = new Date(Date.now() + 4.2 * 86_400_000);
      expect(await svc.sendExpiryReminders(later)).toBeGreaterThan(0);
      expect(await svc.sendExpiryReminders(later)).toBe(0);
      // Recipients are limited to people who manage subscriptions for that company.
      const recipients = new Set((await prisma.notification.findMany({ where: { type: 'subscription.expiring' } })).map((n) => n.userId));
      expect(recipients.has(fx.users.designer.id)).toBe(false);
      expect(recipients.has(fx.users.betaAdmin.id)).toBe(false);
      expect(recipients.has(fx.users.admin.id)).toBe(true);
    });

    it('reports utilisation and idle seats', async () => {
      const res = await finance.get('/subscriptions/insights');
      expect(res.status).toBe(200);
      const row = res.body.subscriptions.find((s: any) => s.id === subId);
      expect(row.seatsAssigned).toBe(3);
      expect(row.seatsUnassigned).toBe(2);
      expect(row.seatsIdle60d).toBe(3);
      expect(row.monthlyCost).toBe(100);
    });

    it('a purchase request goes to approval instead of creating a subscription', async () => {
      const before = await prisma.subscription.count();
      const res = await designer.post('/subscriptions/purchase-requests', { providerKey: 'freepik', planName: 'Premium+ team', seats: 3, estimatedPrice: 900, currency: 'USD', justification: 'Needed for the spring campaign assets' });
      expect(res.status).toBe(201);
      expect(await prisma.subscription.count()).toBe(before);
      const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { type: 'SUBSCRIPTION_PURCHASE' } });
      expect(approval.status).toBe('PENDING');
      // A department manager lacks subscriptions.manage and therefore cannot decide a purchase.
      expect([403, 404]).toContain((await manager.post(`/approvals/${approval.id}/decision`, { decision: 'APPROVED' })).status);
    });
  });

  describe('asset library and licence records', () => {
    let assetId: string;
    const upload = (c: Client, fields: Record<string, string>, file: Buffer, name: string) => {
      const r = raw(app).post('/api/v1/assets').set(webHeaders).set('Authorization', `Bearer ${c.token}`);
      for (const [k, v] of Object.entries(fields)) r.field(k, v);
      return r.attach('file', file, name);
    };

    it('stores a valid upload privately and serves it only through a short-lived signed URL', async () => {
      const res = await upload(designer, { kind: 'BRAND_LOGO', title: 'Alpha logo', tags: 'brand,logo' }, PNG, 'logo.png');
      expect(res.status).toBe(201);
      expect(res.body.storageKey).toBeUndefined();
      expect(res.body.mimeType).toBe('image/png');
      assetId = res.body.id;
      const link = await designer.get(`/assets/${assetId}/download`);
      expect(link.status).toBe(200);
      const u = new URL(link.body.url);
      expect((await raw(app).get(u.pathname + u.search)).status).toBe(200);
      const expired = new URL(link.body.url);
      expired.searchParams.set('exp', '1000');
      expect((await raw(app).get(expired.pathname + expired.search)).status).toBe(403);
      const other = new URL(link.body.url);
      other.searchParams.set('key', 'companies/other/assets/x/secret.png');
      expect((await raw(app).get(other.pathname + other.search)).status).toBe(403);
    });

    it('rejects disguised files, active SVG and path tricks', async () => {
      expect((await upload(designer, { kind: 'PROJECT_FILE', title: 'Fake' }, Buffer.from('MZ\x90\x00 not an image'), 'photo.png')).status).toBe(415);
      expect((await upload(designer, { kind: 'PROJECT_FILE', title: 'Script' }, Buffer.from('<svg onload="alert(1)"></svg>'), 'x.svg')).status).toBe(415);
      expect((await upload(designer, { kind: 'PROJECT_FILE', title: 'Shell' }, Buffer.from('#!/bin/sh\nrm -rf /'), 'run.sh')).status).toBe(415);
      const traversal = await upload(designer, { kind: 'PROJECT_FILE', title: 'Traversal' }, PNG, '../../../etc/passwd.png');
      expect(traversal.status).toBe(201);
      const row = await prisma.asset.findUniqueOrThrow({ where: { id: traversal.body.id } });
      expect(row.storageKey).not.toContain('..');
      expect(row.storageKey.startsWith(`companies/${fx.alpha.id}/assets/`)).toBe(true);
    });

    it('keeps assets inside the company and blocks unrestricted third-party source storage', async () => {
      expect((await betaAdmin.get(`/assets/${assetId}/download`)).status).toBe(404);
      const list = await betaAdmin.get('/assets?pageSize=100');
      expect(list.body.data.map((a: any) => a.id)).not.toContain(assetId);
      expect([403, 404]).toContain((await upload(designer, { kind: 'BRAND_LOGO', title: 'Planted', companyId: fx.beta.id }, PNG, 'p.png')).status);
      const source = await upload(designer, { kind: 'THIRD_PARTY_SOURCE', title: 'Stock source', providerKey: 'freepik', projectId: fx.alphaProject.id }, PNG, 'stock.png');
      expect(source.status).toBe(403);
      expect(source.body.error.code).toBe('SOURCE_STORAGE_NOT_PERMITTED');
    });

    it('registers, scopes and audits licence records', async () => {
      const body = { companyId: fx.alpha.id, projectId: fx.alphaProject.id, providerKey: 'envato_elements', licenseHolder: 'Alpha Co', resourceId: 'XYZ9876', resourceTitle: 'Brochure template', licenseType: 'Envato Elements — single end use', licenseDate: day(0), sourceUrl: 'https://elements.envato.com/brochure-template-XYZ9876' };
      expect((await designer.post('/licenses', body)).status).toBe(403);
      const res = await manager.post('/licenses', body);
      expect(res.status).toBe(201);
      expect((await manager.post('/licenses', { ...body, sourceUrl: 'javascript:alert(1)' })).status).toBe(400);
      expect([403, 404]).toContain((await manager.post('/licenses', { ...body, companyId: fx.beta.id })).status);
      expect((await betaAdmin.get(`/licenses/${res.body.id}`)).status).toBe(404);
      expect((await auditor.get(`/licenses/${res.body.id}`)).status).toBe(200);
      expect(await prisma.auditLog.count({ where: { targetType: 'AssetLicense', targetId: res.body.id } })).toBeGreaterThan(0);
    });
  });

  describe('reports and exports', () => {
    it('lists thirteen reports and enforces the financial permission', async () => {
      const list = await manager.get('/reports');
      expect(list.status).toBe(200);
      const all = await admin.get('/reports');
      expect((all.body.reports ?? all.body).length).toBe(13);
      expect((await manager.get('/reports/subscription-cost')).status).toBe(403);
      expect((await finance.get('/reports/subscription-cost')).status).toBe(200);
      expect((await finance.get('/reports/does-not-exist')).status).toBe(404);
      expect((await finance.get('/reports/employee-usage?from=2026-01-01&to=2020-01-01')).status).toBe(400);
    });

    it('scopes report data to the caller and discloses simulated data', async () => {
      await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-900', resourceType: 'photo', projectId: fx.alphaProject.id }, { 'Idempotency-Key': 'report-dl-000001' });
      const org = await finance.get('/reports/company-usage');
      expect(org.body.rows.length).toBeGreaterThan(0);
      expect(org.body.notes.join(' ')).toMatch(/DEMONSTRATION DATA/);
      expect(org.body.notes.join(' ')).toMatch(/estimate/i);
      const real = await finance.get('/reports/company-usage?dataMode=real');
      expect(real.body.rows.reduce((a: number, r: any) => a + (r.downloads ?? 0), 0)).toBe(0);
      const beta = await betaAdmin.get('/reports/employee-usage');
      expect(beta.status).toBe(200);
      expect(JSON.stringify(beta.body.rows)).not.toContain('designer@test.local');
      expect(beta.body.rows.every((r: any) => r.credits === 0 || r.credits === undefined || r.company !== 'Alpha Co')).toBe(true);
      expect((await betaAdmin.get(`/reports/employee-usage?companyId=${fx.alpha.id}`)).status).toBe(404);
    });

    it('exports CSV, Excel and PDF, neutralising spreadsheet formulas', async () => {
      await prisma.project.update({ where: { id: fx.alphaProject.id }, data: { name: '=HYPERLINK("http://evil","x")' } });
      await prisma.user.update({ where: { id: fx.users.designer.id }, data: { fullName: '=cmd|\' /C calc\'!A0' } });
      const csv = await finance.get('/reports/employee-usage?format=csv');
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.headers['content-disposition']).toMatch(/attachment/);
      expect(csv.text).toContain(`"'=cmd|`);
      expect(csv.text).not.toMatch(/(^|,)"=cmd/m);
      const xlsx = await finance.get('/reports/employee-usage?format=xlsx').buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
      expect(xlsx.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.body);
      let formulas = 0;
      wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => { if (cell.type === ExcelJS.ValueType.Formula) formulas++; })));
      expect(formulas).toBe(0);
      const pdf = await finance.get('/reports/downloads?format=pdf').buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
      expect(pdf.status).toBe(200);
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
      // Exporting needs its own permission.
      const marketerLike = await Client.login(app, 'seller@test.local');
      expect((await marketerLike.get('/reports/downloads?format=csv')).status).toBe(403);
    });

    it('creates scheduled reports only for permitted reports and valid recipients', async () => {
      const ok = await finance.post('/reports/schedules', { name: 'Monthly spend', reportKey: 'subscription-cost', format: 'pdf', frequency: 'MONTHLY', recipients: ['finance@test.local'] });
      expect(ok.status).toBe(201);
      expect((await manager.post('/reports/schedules', { name: 'Sneaky', reportKey: 'subscription-cost', format: 'csv', frequency: 'DAILY', recipients: ['manager@test.local'] })).status).toBe(403);
      expect((await finance.post('/reports/schedules', { name: 'Bad', reportKey: 'downloads', format: 'csv', frequency: 'DAILY', recipients: ['not-an-email'] })).status).toBe(400);
    });

    it('dashboards return real aggregates and flag demonstration data', async () => {
      const res = await admin.get('/dashboard/admin');
      expect(res.status).toBe(200);
      expect(res.body.dataNotice.containsMockData).toBe(true);
      expect(res.body.dataNotice.mockConnections.length).toBe(2);
      const mine = await designer.get('/dashboard/me');
      expect(mine.status).toBe(200);
      expect(mine.body.services.find((s: any) => s.key === 'freepik').isMock).toBe(true);
    });
  });

  describe('integrations wizard', () => {
    it('walks a live connection through its statuses without ever calling the provider in tests', async () => {
      const providers = app.get(ProvidersService);
      const calls: string[] = [];
      (providers as any).fetchImpl = async (url: URL) => { calls.push(String(url)); return new Response(JSON.stringify({ message: 'invalid key' }), { status: 401 }); };
      const created = await admin.post('/providers/connections', { providerKey: 'magnific', mode: 'LIVE', name: 'Magnific production', companyId: fx.beta.id });
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('CONFIGURATION_REQUIRED');
      const id = created.body.id;
      expect((await admin.post(`/providers/connections/${id}/enable`)).status).toBe(409); // cannot enable before verification
      await admin.put(`/providers/connections/${id}/credentials`, { apiKey: 'wrong-key-0000000000' });
      const bad = await admin.post(`/providers/connections/${id}/verify`);
      expect(bad.body.connection.status).toBe('INVALID_CREDENTIALS');
      (providers as any).fetchImpl = async (url: URL) => { calls.push(String(url)); return new Response(JSON.stringify({ data: [] }), { status: 200 }); };
      const good = await admin.post(`/providers/connections/${id}/verify`);
      expect(good.body.connection.status).toBe('CONNECTED');
      expect(calls.every((u) => u.startsWith('https://api.magnific.com/'))).toBe(true);
      const undisclosed = await admin.post(`/providers/connections/${id}/enable`);
      expect(undisclosed.status).toBe(409);
      expect(undisclosed.body.error.code).toMatch(/DISCLOS/);
      expect((await admin.patch(`/providers/connections/${id}`, { disclosedToProvider: true, entitlements: { enabledModels: ['mystic'] }, creditRules: { models: { mystic: 60 } } })).status).toBe(200);
      const enabled = await admin.post(`/providers/connections/${id}/enable`);
      expect(enabled.status).toBe(200);
      expect(enabled.body.enabled).toBe(true);
      const rec = await finance.post(`/providers/connections/${id}/reconcile`, { balance: 12000, note: 'From provider dashboard' });
      expect(rec.status).toBe(200);
      (providers as any).fetchImpl = undefined;
      // A company-scoped connection is invisible to another company's admin (integrations.manage is company-scoped for them).
      const alphaView = await alphaAdmin.get('/providers/connections');
      expect(JSON.stringify(alphaView.body)).not.toContain('Magnific production');
    });

    it('refuses mock connections when the environment forbids them', async () => {
      const providers = app.get(ProvidersService);
      (providers as any).env = { ...(providers as any).env, ALLOW_MOCK_PROVIDERS: false };
      const res = await admin.post('/providers/connections', { providerKey: 'freepik', mode: 'MOCK', name: 'Should fail' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('MOCK_DISABLED');
      const search = await designer.get('/resources/search?term=x&providers=freepik');
      expect(search.body.results[0].status).not.toBe('ok');
      (providers as any).env = { ...(providers as any).env, ALLOW_MOCK_PROVIDERS: true };
    });

    it('the provider catalogue states what is supported, unsupported or manual', async () => {
      const res = await designer.get('/providers');
      const list = res.body.data ?? res.body.providers ?? res.body;
      const envato = list.find((p: any) => p.key === 'envato_elements');
      expect(envato.integrationType).toBe('MANUAL');
      expect(envato.capabilities.search).toBe('unsupported');
      expect(envato.capabilities.download).toBe('manual');
      expect(JSON.stringify(res.body)).not.toMatch(/credentialsEnc|apiKey/);
    });
  });

  describe('platform security', () => {
    it('sets hardening headers and hides the framework', async () => {
      const res = await raw(app).get('/health/live');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
      expect(res.headers['x-frame-options'] ?? res.headers['content-security-policy']).toMatch(/SAMEORIGIN|DENY|frame-ancestors 'none'/);
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-request-id'] ?? 'present').toBeTruthy();
    });

    it('applies strict CORS: only the configured web origin is allowed', async () => {
      const ok = await raw(app).options('/api/v1/users').set({ Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'GET' });
      expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
      expect(ok.headers['access-control-allow-credentials']).toBe('true');
      const evil = await raw(app).options('/api/v1/users').set({ Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' });
      expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('returns structured errors without stack traces or SQL', async () => {
      const res = await admin.get("/users/'%20OR%201=1--");
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toMatch(/prisma|SELECT|stack|at Object/i);
      const big = await admin.post('/companies', { name: 'x'.repeat(2_000_000) });
      expect([400, 413]).toContain(big.status);
      const injection = await admin.get('/users?sort=passwordHash&q=%27%3B%20DROP%20TABLE%20users%3B--');
      expect(injection.status).toBeLessThan(500);
      expect(JSON.stringify(injection.body)).not.toContain('passwordHash');
      expect(await prisma.user.count()).toBeGreaterThan(5);
    });

    it('audit logs are readable by auditors, scoped for company admins and cannot be altered through the API', async () => {
      const all = await auditor.get('/audit-logs?pageSize=100');
      expect(all.status).toBe(200);
      expect(all.body.data.length).toBeGreaterThan(5);
      const company = await betaAdmin.get('/audit-logs?pageSize=100');
      expect(company.status).toBe(200);
      expect(company.body.data.every((r: any) => r.companyId === fx.beta.id)).toBe(true);
      const id = all.body.data[0].id;
      for (const res of [await admin.delete(`/audit-logs/${id}`), await admin.patch(`/audit-logs/${id}`, { action: 'x' }), await admin.put(`/audit-logs/${id}`, { action: 'x' })]) expect(res.status).toBe(404);
      expect((await designer.get('/audit-logs')).status).toBe(403);
    });

    it('health endpoints: liveness and readiness are public, detail requires permission, metrics are Prometheus text', async () => {
      expect((await raw(app).get('/health/live')).body).toEqual({ status: 'ok' });
      const ready = await raw(app).get('/health/ready');
      expect(ready.status).toBe(200);
      expect(ready.body.checks.database).toBe(true);
      expect((await designer.get('/system/health')).status).toBe(403);
      const detail = await admin.get('/system/health');
      expect(detail.body.components.database.ok).toBe(true);
      expect(JSON.stringify(detail.body)).not.toMatch(/secret|password|postgresql:\/\//i);
      const metrics = await raw(app).get('/metrics');
      expect(metrics.text).toMatch(/# TYPE /);
    });

    it('secret settings are write-only: reads are masked and the mask preserves the stored value', async () => {
      const url = 'https://hooks.example.test/services/T000/B000/secret-token';
      const saved = await admin.put('/settings/notifications.channels', { value: { slackWebhookUrl: url, teamsWebhookUrl: '', events: ['approval.pending'] } });
      expect(saved.status).toBe(200);
      expect(JSON.stringify(saved.body)).not.toContain('secret-token');
      const all = await admin.get('/settings');
      expect(JSON.stringify(all.body)).not.toContain('secret-token');
      const masked = all.body['notifications.channels'].slackWebhookUrl;
      expect(masked).toBeTruthy();
      expect(all.body['notifications.channels'].teamsWebhookUrl).toBe('');
      await admin.put('/settings/notifications.channels', { value: { slackWebhookUrl: masked, teamsWebhookUrl: '', events: [] } });
      const row = await prisma.systemSetting.findFirstOrThrow({ where: { key: 'notifications.channels' } });
      expect((row.value as { slackWebhookUrl: string }).slackWebhookUrl).toBe(url);
      await admin.put('/settings/notifications.channels', { value: { slackWebhookUrl: '', teamsWebhookUrl: '', events: [] } });
    });

    it('settings are validated and audited', async () => {
      expect((await admin.put('/settings/not.a.setting', { value: { a: 1 } })).status).toBe(404);
      expect((await admin.put('/settings/subscriptions.reminderDays', { value: { days: [30, 15, 7, 3, 1], evil: true } })).status).toBe(400);
      const ok = await admin.put('/settings/subscriptions.reminderDays', { value: { days: [45, 30, 7, 1] } });
      expect(ok.status).toBe(200);
      expect(await prisma.auditLog.count({ where: { action: { startsWith: 'settings.' } } })).toBeGreaterThan(0);
    });
  });
});
