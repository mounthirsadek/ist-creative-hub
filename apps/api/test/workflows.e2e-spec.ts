import { INestApplication } from '@nestjs/common';
import { ApprovalsService } from '../src/approvals/approvals.service';
import { GenerationsService } from '../src/creative/generations.service';
import { MockAiAdapter } from '../src/providers/adapters/mock.adapters';
import { Client, closeApp, createApp, Fixture, prisma, seedFixture, waitFor } from './helpers';

describe('Downloads, AI jobs and approvals', () => {
  let app: INestApplication;
  let fx: Fixture;
  let designer: Client, designer2: Client, manager: Client, seller: Client, admin: Client, betaAdmin: Client;
  let n = 0;
  const key = () => ({ 'Idempotency-Key': `wf-key-${Date.now()}-${++n}` });
  const acct = (id: string) => prisma.creditAccount.findUniqueOrThrow({ where: { id } });
  const job = (id: string) => prisma.generationJob.findUniqueOrThrow({ where: { id }, include: { outputs: true } });
  const done = (id: string) => waitFor(async () => { const j = await job(id); return ['COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED'].includes(j.status) ? j : null; });

  beforeAll(async () => {
    fx = await seedFixture();
    app = await createApp();
    [designer, designer2, manager, seller, admin, betaAdmin] = await Promise.all(['designer', 'designer2', 'manager', 'seller', 'admin', 'beta.admin'].map((u) => Client.login(app, `${u}@test.local`)));
  });
  afterAll(() => closeApp(app));

  describe('API downloads (mock Freepik)', () => {
    it('searches, labels mock data, and tells the truth about providers without a search API', async () => {
      const res = await designer.get('/resources/search?term=skyline');
      expect(res.status).toBe(200);
      const freepik = res.body.results.find((r: any) => r.providerKey === 'freepik');
      expect(freepik.status).toBe('ok');
      expect(freepik.isMock).toBe(true);
      expect(freepik.items.length).toBeGreaterThan(0);
      expect(freepik.items[0].title).toMatch(/MOCK/);
      const envato = res.body.results.find((r: any) => r.providerKey === 'envato_elements');
      expect(envato.status).toBe('unsupported');
      expect(envato.items).toEqual([]); // no fabricated results
      expect(envato.externalSearchUrl).toMatch(/^https:\/\/elements\.envato\.com/);
      // AI-only and never-granted providers are left out unless they are asked for by name.
      expect(res.body.results.map((r: any) => r.providerKey)).not.toContain('magnific');
      expect(res.body.results.filter((r: any) => ['error', 'unavailable'].includes(r.status))).toEqual([]);
    });

    it('identifies a resource from its official link without contacting the provider', async () => {
      const get = (url: string) => designer.get(`/resources/resolve?url=${encodeURIComponent(url)}`);
      const stock = await get('https://www.freepik.com/free-photo/office-team_15667327.htm');
      expect(stock.status).toBe(200);
      expect(stock.body).toMatchObject({ providerKey: 'freepik', id: '15667327', workflow: 'API' });
      expect((await get('https://elements.envato.com/corporate-intro-ABC123XYZ')).body).toMatchObject({ providerKey: 'envato_elements', workflow: 'MANUAL' });
      const bad = await get('https://example.com/a_12345.htm');
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('INVALID_RESOURCE_URL');
    });

    it('downloads once, charges once, records the transaction, and replays idempotently', async () => {
      const before = await acct(fx.accounts.designer.id);
      const k = key();
      const body = { providerKey: 'freepik', resourceId: 'mock-photo-77', resourceType: 'photo', projectId: fx.alphaProject.id };
      const first = await designer.post('/downloads', body, k);
      expect(first.status).toBe(201);
      expect(first.body.request.status).toBe('COMPLETED');
      expect(first.body.request.estimatedCredits).toBe(5);
      expect(first.body.ticket.url).toBeTruthy();
      const replay = await designer.post('/downloads', body, k);
      expect(replay.body.replayed).toBe(true);
      expect(replay.body.request.id).toBe(first.body.request.id);
      // 10 concurrent replays of the same intent still produce one charge
      await Promise.all(Array.from({ length: 10 }, () => designer.post('/downloads', body, k)));
      const after = await acct(fx.accounts.designer.id);
      expect(after.balance).toBe(before.balance - 5);
      expect(after.reserved).toBe(before.reserved);
      expect(await prisma.downloadRequest.count({ where: { userId: fx.users.designer.id, resourceId: 'mock-photo-77' } })).toBe(1);
      expect(await prisma.downloadTransaction.count({ where: { downloadRequestId: first.body.request.id } })).toBe(1);
      const usage = await prisma.usageRecord.findMany({ where: { userId: fx.users.designer.id, type: 'DOWNLOAD' } });
      expect(usage.filter((u) => u.referenceId === first.body.request.id)).toHaveLength(1);
      expect(usage.every((u) => u.isMock)).toBe(true); // simulated data stays flagged
    });

    it('detects a duplicate request and requires explicit confirmation before charging again', async () => {
      const body = { providerKey: 'freepik', resourceId: 'mock-photo-77', resourceType: 'photo', projectId: fx.alphaProject.id };
      const dup = await designer.post('/downloads', body, key());
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('DUPLICATE_REQUEST');
      const confirmed = await designer.post('/downloads', { ...body, confirmDuplicate: true }, key());
      expect(confirmed.status).toBe(201);
    });

    it('does not hand out a second provider file from an already completed request', async () => {
      const first = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-vector-5', resourceType: 'vector', projectId: fx.alphaProject.id }, key());
      const again = await designer.post(`/downloads/${first.body.request.id}/execute`);
      expect(again.status).toBe(409);
    });

    it('requires an Idempotency-Key', async () => {
      const res = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-1' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    it('blocks until the provider policy has been acknowledged', async () => {
      const policy = await prisma.providerPolicy.findFirstOrThrow({ where: { providerId: fx.providers.get('freepik')!.id } });
      await prisma.policyAcknowledgement.delete({ where: { userId_policyId: { userId: fx.users.designer2.id, policyId: policy.id } } });
      const body = { providerKey: 'freepik', resourceId: 'mock-photo-2', resourceType: 'photo', projectId: fx.alphaProject.id };
      const blocked = await designer2.post('/downloads', body, key());
      expect(blocked.status).toBe(428);
      expect(blocked.body.error.code).toBe('POLICY_ACK_REQUIRED');
      expect((await designer2.post(`/providers/policies/${policy.id}/acknowledge`)).status).toBe(204);
      expect((await designer2.post('/downloads', body, key())).status).toBe(201);
      const ack = await prisma.policyAcknowledgement.findUniqueOrThrow({ where: { userId_policyId: { userId: fx.users.designer2.id, policyId: policy.id } } });
      expect(ack.acknowledgedAt).toBeInstanceOf(Date);
    });

    it('refuses when the company has no access grant, and when credits are insufficient', async () => {
      await prisma.providerAccess.updateMany({ where: { companyId: fx.alpha.id, providerId: fx.providers.get('freepik')!.id }, data: { allowed: false } });
      const denied = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-3', projectId: fx.alphaProject.id }, key());
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('PROVIDER_ACCESS_NOT_GRANTED');
      await prisma.providerAccess.updateMany({ where: { companyId: fx.alpha.id }, data: { allowed: true } });

      const bal = await acct(fx.accounts.designer.id);
      await prisma.creditAccount.update({ where: { id: bal.id }, data: { balance: bal.reserved + 2 } });
      const poor = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-4', projectId: fx.alphaProject.id }, key());
      expect(poor.status).toBe(402);
      expect(poor.body.error.code).toBe('INSUFFICIENT_CREDITS');
      expect(await prisma.downloadRequest.count({ where: { resourceId: 'mock-photo-4' } })).toBe(0); // nothing left behind
      await prisma.creditAccount.update({ where: { id: bal.id }, data: { balance: 5_000 } });
    });

    it('enforces a per-employee daily download limit', async () => {
      const today = await prisma.downloadRequest.count({ where: { userId: fx.users.designer2.id } });
      await prisma.user.update({ where: { id: fx.users.designer2.id }, data: { dailyDownloadLimit: today + 1 } });
      expect((await designer2.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-10', projectId: fx.alphaProject.id }, key())).status).toBe(201);
      const over = await designer2.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-11', projectId: fx.alphaProject.id }, key());
      expect(over.status).toBe(429);
      await prisma.user.update({ where: { id: fx.users.designer2.id }, data: { dailyDownloadLimit: null } });
    });
  });

  describe('Manual workflow (Envato Elements) with approval', () => {
    let requestId: string;
    let approvalId: string;
    const url = 'https://elements.envato.com/corporate-presentation-template-ABC123';

    it('never returns a file or ticket for a manual provider; it creates a request awaiting approval', async () => {
      await prisma.approvalRule.create({ data: { organizationId: fx.organization.id, name: 'Envato requests', type: 'DOWNLOAD', providerKey: 'envato_elements', approverRoleKey: 'department_manager', priority: 1 } });
      const body = { providerKey: 'envato_elements', resourceUrl: url, resourceType: 'presentation-template', projectId: fx.alphaProject.id, justification: 'Client pitch deck' };
      // Seat-based provider: without a personally assigned seat the request is refused.
      const noSeat = await designer.post('/downloads', body, key());
      expect(noSeat.status).toBe(403);
      expect(noSeat.body.error.code).toBe('NO_LICENSED_SEAT');
      const sub = await admin.post('/subscriptions', { providerKey: 'envato_elements', companyId: fx.alpha.id, name: 'Envato Teams', type: 'Teams', accountOwner: 'licences@test.local', billingPeriod: 'ANNUAL', purchasePrice: 1908, currency: 'USD', startDate: new Date(Date.now() - 86_400_000).toISOString(), expirationDate: new Date(Date.now() + 200 * 86_400_000).toISOString(), seatsTotal: 1 });
      expect(sub.status).toBe(201);
      expect((await admin.post(`/subscriptions/${sub.body.id}/seats`, { userId: fx.users.designer.id })).status).toBe(201);
      const res = await designer.post('/downloads', body, key());
      expect(res.status).toBe(201);
      expect(res.body.ticket).toBeNull();
      expect(res.body.request.workflow).toBe('MANUAL');
      expect(res.body.request.status).toBe('PENDING_APPROVAL');
      requestId = res.body.request.id;
      approvalId = res.body.request.approvalRequestId;
      expect(approvalId).toBeTruthy();
      expect((await designer.post(`/downloads/${requestId}/report`, { licenseType: 'Envato Elements' })).status).toBe(409); // cannot skip approval
    });

    it('only accepts official Envato Elements URLs', async () => {
      for (const bad of ['https://elements.envato.com.evil.example/x', 'http://elements.envato.com/x', 'https://example.com/elements.envato.com', 'javascript:alert(1)']) {
        const res = await designer.post('/downloads', { providerKey: 'envato_elements', resourceUrl: bad, projectId: fx.alphaProject.id }, key());
        expect(res.status).toBe(400);
      }
    });

    it('enforces segregation of duties and scope on decisions', async () => {
      const inbox = await manager.get('/approvals?view=inbox');
      expect(inbox.body.data.map((a: any) => a.id)).toContain(approvalId);
      expect((await designer.post(`/approvals/${approvalId}/decision`, { decision: 'APPROVED' })).status).toBe(403); // no permission
      expect((await seller.post(`/approvals/${approvalId}/decision`, { decision: 'APPROVED' })).status).toBe(403);
      expect((await betaAdmin.post(`/approvals/${approvalId}/decision`, { decision: 'APPROVED' })).status).toBe(404); // other company
      expect((await betaAdmin.get(`/approvals/${approvalId}`)).status).toBe(404);
    });

    it('approves with a comment, then the employee reports the manual download and a licence record is created', async () => {
      const decision = await manager.post(`/approvals/${approvalId}/decision`, { decision: 'APPROVED', comment: 'OK for the pitch' });
      expect(decision.status).toBe(200);
      const again = await manager.post(`/approvals/${approvalId}/decision`, { decision: 'APPROVED' });
      expect(again.status).toBe(409); // decided once
      const detail = await designer.get(`/downloads/${requestId}`);
      expect(detail.body.status).toBe('AWAITING_EMPLOYEE');
      expect(detail.body.instructions.officialUrl ?? detail.body.instructions.url ?? JSON.stringify(detail.body.instructions)).toContain('elements.envato.com');
      const report = await designer.post(`/downloads/${requestId}/report`, { licenseType: 'Envato Elements — single end use', fileFormat: 'pptx', notes: 'Licensed for Alpha Campaign' });
      expect(report.status).toBe(200);
      expect(report.body.request.status).toBe('COMPLETED');
      const row = await prisma.downloadRequest.findUniqueOrThrow({ where: { id: requestId } });
      expect(row.licenseId).toBeTruthy();
      const license = await prisma.assetLicense.findUniqueOrThrow({ where: { id: row.licenseId! } });
      expect(license).toMatchObject({ providerKey: 'envato_elements', companyId: fx.alpha.id, projectId: fx.alphaProject.id, sourceUrl: url });
      const history = await manager.get(`/approvals/${approvalId}`);
      expect(history.body.status).toMatch(/APPROVED|COMPLETED/);
      expect(history.body.decisions.map((d: any) => d.comment)).toContain('OK for the pitch');
    });

    it('a rejection releases reserved credits and notifies the requester', async () => {
      await prisma.approvalRule.create({ data: { organizationId: fx.organization.id, name: 'Freepik videos', type: 'DOWNLOAD', providerKey: 'freepik', resourceType: 'video', approverRoleKey: 'department_manager', priority: 2 } });
      const before = await acct(fx.accounts.designer.id);
      const res = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-video-1', resourceType: 'video', projectId: fx.alphaProject.id }, key());
      expect(res.body.request.status).toBe('PENDING_APPROVAL');
      expect((await acct(fx.accounts.designer.id)).reserved).toBe(before.reserved + 5);
      const rej = await manager.post(`/approvals/${res.body.request.approvalRequestId}/decision`, { decision: 'REJECTED', comment: 'Use existing footage' });
      expect(rej.status).toBe(200);
      const after = await acct(fx.accounts.designer.id);
      expect(after.reserved).toBe(before.reserved);
      expect(after.balance).toBe(before.balance);
      expect((await prisma.downloadRequest.findUniqueOrThrow({ where: { id: res.body.request.id } })).status).toBe('REJECTED');
      const notes = await designer.get('/notifications');
      expect(JSON.stringify(notes.body)).toMatch(/rejected/i);
    });

    it('a requester can cancel their own pending request; approvals expire automatically', async () => {
      const a = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-video-2', resourceType: 'video', projectId: fx.alphaProject.id }, key());
      expect((await designer.post(`/downloads/${a.body.request.id}/cancel`)).status).toBe(204);
      expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: a.body.request.approvalRequestId } })).status).toBe('CANCELLED');
      const b = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-video-3', resourceType: 'video', projectId: fx.alphaProject.id }, key());
      await prisma.approvalRequest.update({ where: { id: b.body.request.approvalRequestId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const reservedBefore = (await acct(fx.accounts.designer.id)).reserved;
      await app.get(ApprovalsService).expireDue();
      expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: b.body.request.approvalRequestId } })).status).toBe('EXPIRED');
      expect((await prisma.downloadRequest.findUniqueOrThrow({ where: { id: b.body.request.id } })).status).toBe('EXPIRED');
      expect((await acct(fx.accounts.designer.id)).reserved).toBe(reservedBefore - 5);
      expect((await manager.post(`/approvals/${b.body.request.approvalRequestId}/decision`, { decision: 'APPROVED' })).status).toBe(409);
    });

    it('an employee who may only request downloads always needs approval', async () => {
      const res = await seller.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-50', resourceType: 'photo' }, key());
      expect(res.status).toBe(201);
      expect(res.body.request.status).toBe('PENDING_APPROVAL');
      expect(res.body.ticket).toBeNull();
    });
  });

  describe('AI jobs (mock Magnific)', () => {
    const gen = (c: Client, extra: object = {}, k = key()) => c.post('/generations', { providerKey: 'magnific', type: 'TEXT_TO_IMAGE', model: 'mock-image', prompt: 'a calm harbour at dawn', projectId: fx.alphaProject.id, ...extra }, k);

    it('runs asynchronously to completion, stores outputs, settles credits as an estimate', async () => {
      const before = await acct(fx.accounts.designer.id);
      const res = await gen(designer, { numOutputs: 2 });
      expect(res.status).toBe(201);
      expect(['QUEUED', 'SUBMITTED', 'PROCESSING']).toContain(res.body.job.status);
      expect(res.body.job.estimatedCredits).toBe(20);
      const j = await done(res.body.job.id);
      expect(j.status).toBe('COMPLETED');
      expect(j.outputs).toHaveLength(2);
      expect(j.isMock).toBe(true);
      const after = await acct(fx.accounts.designer.id);
      expect(after.balance).toBe(before.balance - 20);
      expect(after.reserved).toBe(before.reserved);
      const settlement = await prisma.creditTransaction.findFirstOrThrow({ where: { groupId: j.reservationGroupId!, type: 'SETTLEMENT', accountId: after.id } });
      expect(settlement.isEstimate).toBe(true); // the mock provider confirms no cost
      const view = await designer.get(`/generations/${j.id}`);
      expect(view.body.outputs[0].previewUrl).toMatch(/^http/);
      const file = await (await import('supertest')).default(app.getHttpServer()).get(new URL(view.body.outputs[0].previewUrl).pathname + new URL(view.body.outputs[0].previewUrl).search);
      expect(file.status).toBe(200);
      const tampered = view.body.outputs[0].previewUrl.replace(/sig=[^&]+/, 'sig=deadbeef');
      const bad = await (await import('supertest')).default(app.getHttpServer()).get(new URL(tampered).pathname + new URL(tampered).search);
      expect(bad.status).toBe(403);
    });

    it('is idempotent: the same key never submits a second paid job', async () => {
      const submissions = MockAiAdapter.submissions;
      const k = key();
      const results = await Promise.all(Array.from({ length: 6 }, () => gen(designer, { prompt: 'idempotent job' }, k)));
      const ids = new Set(results.map((r) => r.body.job.id));
      expect(ids.size).toBe(1);
      await done([...ids][0]);
      expect(MockAiAdapter.submissions).toBe(submissions + 1);
    });

    it('a failed job releases its credits and is NOT retried automatically', async () => {
      const before = await acct(fx.accounts.designer.id);
      const submissions = MockAiAdapter.submissions;
      const res = await gen(designer, { prompt: 'storm [fail]' });
      const j = await done(res.body.job.id);
      expect(j.status).toBe('FAILED');
      expect(j.error).toMatch(/Simulated generation failure/);
      const after = await acct(fx.accounts.designer.id);
      expect(after.balance).toBe(before.balance);
      expect(after.reserved).toBe(before.reserved);
      await app.get(GenerationsService).recoverStuck();
      await new Promise((r) => setTimeout(r, 500));
      expect(MockAiAdapter.submissions).toBe(submissions + 1); // exactly one provider submission

      // An explicit, user-initiated retry creates a new job with a new idempotency key.
      await prisma.generationJob.update({ where: { id: j.id }, data: { prompt: 'storm cleared' } });
      const retry = await designer.post(`/generations/${j.id}/retry`, {}, key());
      expect(retry.status).toBe(201);
      expect(retry.body.job.id).not.toBe(j.id);
      expect((await done(retry.body.job.id)).status).toBe('COMPLETED');
      expect(MockAiAdapter.submissions).toBe(submissions + 2);
    });

    it('a provider rejection at submission fails the job without consuming credits', async () => {
      const before = await acct(fx.accounts.designer.id);
      const res = await gen(designer, { prompt: 'invalid [reject]' });
      const j = await done(res.body.job.id);
      expect(j.status).toBe('FAILED');
      expect((await acct(fx.accounts.designer.id)).balance).toBe(before.balance);
      const rl = await gen(designer, { prompt: 'busy [ratelimit]' });
      const j2 = await done(rl.body.job.id);
      expect(j2.status).toBe('FAILED'); // surfaced to the user; never silently re-submitted
      expect((await acct(fx.accounts.designer.id)).reserved).toBe(before.reserved);
    });

    it('validates model, operation, outputs and project', async () => {
      expect((await gen(designer, { model: 'mock-video', type: 'TEXT_TO_IMAGE' })).status).toBe(403);
      expect((await gen(designer, { numOutputs: 8 })).status).toBe(400);
      expect((await gen(designer, { aspectRatio: '7:1' })).status).toBe(400);
      expect((await gen(designer, { projectId: null })).status).toBe(400);
      expect((await gen(designer, { type: 'TEXT_TO_VIDEO', model: 'mock-video' })).status).toBe(403); // designers lack ai.generate_video
      expect((await gen(designer, { type: 'UPSCALE', model: 'mock-upscale', prompt: undefined })).status).toBe(400); // needs a reference image
    });

    it('routes expensive jobs through approval and only submits after approval', async () => {
      await prisma.approvalRule.create({ data: { organizationId: fx.organization.id, name: 'Costly jobs', type: 'GENERATION', minCreditCost: 30, approverRoleKey: 'department_manager', priority: 1 } });
      const submissions = MockAiAdapter.submissions;
      const res = await gen(designer, { numOutputs: 4, prompt: 'four hero images' });
      expect(res.body.job.status).toBe('PENDING_APPROVAL');
      await new Promise((r) => setTimeout(r, 300));
      expect(MockAiAdapter.submissions).toBe(submissions);
      const row = await job(res.body.job.id);
      expect((await manager.post(`/approvals/${row.approvalRequestId}/decision`, { decision: 'APPROVED' })).status).toBe(200);
      expect((await done(row.id)).status).toBe('COMPLETED');
      expect(MockAiAdapter.submissions).toBe(submissions + 1);
    });

    it('a manager cannot approve their own request', async () => {
      await prisma.creditAccount.create({ data: { organizationId: fx.organization.id, ownerType: 'USER', ownerId: fx.users.manager.id, balance: 500 } });
      const res = await gen(manager, { numOutputs: 4, prompt: 'self approval attempt' });
      expect(res.body.job.status).toBe('PENDING_APPROVAL');
      const row = await job(res.body.job.id);
      const self = await manager.post(`/approvals/${row.approvalRequestId}/decision`, { decision: 'APPROVED' });
      expect(self.status).toBe(403);
      expect((await admin.post(`/approvals/${row.approvalRequestId}/decision`, { decision: 'REJECTED', comment: 'Not needed' })).status).toBe(200);
      expect((await job(row.id)).status).toBe('REJECTED');
    });

    it('cancelling a pending job releases the reservation', async () => {
      const before = await acct(fx.accounts.designer.id);
      const res = await gen(designer, { numOutputs: 4, prompt: 'to be cancelled' });
      expect((await acct(fx.accounts.designer.id)).reserved).toBe(before.reserved + 40);
      expect((await designer.post(`/generations/${res.body.job.id}/cancel`)).status).toBe(204);
      expect((await job(res.body.job.id)).status).toBe('CANCELLED');
      expect((await acct(fx.accounts.designer.id)).reserved).toBe(before.reserved);
      expect((await designer2.post(`/generations/${res.body.job.id}/cancel`)).status).toBe(404);
    });

    it('rejects webhooks with an invalid token', async () => {
      const j = await prisma.generationJob.findFirstOrThrow({ where: { status: 'COMPLETED' } });
      const res = await (await import('supertest')).default(app.getHttpServer()).post(`/api/v1/webhooks/magnific/not-a-valid-token/${j.id}`).send({ status: 'FAILED' });
      expect([401, 403, 404]).toContain(res.status);
      expect((await job(j.id)).status).toBe('COMPLETED');
    });
  });
});
