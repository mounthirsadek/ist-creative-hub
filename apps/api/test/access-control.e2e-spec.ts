import { INestApplication } from '@nestjs/common';
import { ALL_PERMISSION_KEYS } from '../src/common/permissions';
import { ACCESS, Client, closeApp, createApp, Fixture, prisma, seedFixture } from './helpers';

describe('Access set on the user account', () => {
  let app: INestApplication;
  let fx: Fixture;
  let admin: Client, hr: Client, finance: Client, manager: Client, designer: Client, designer2: Client, seller: Client, auditor: Client;
  beforeAll(async () => {
    fx = await seedFixture();
    app = await createApp();
    [admin, hr, finance, manager, designer, designer2, seller, auditor] = await Promise.all(
      ['admin', 'hr', 'finance', 'manager', 'designer', 'designer2', 'seller', 'auditor'].map((n) => Client.login(app, `${n}@test.local`)),
    );
  });
  afterAll(() => closeApp(app));

  describe('permission enforcement on the backend', () => {
    it.each([
      ['get', '/users'], ['get', '/audit-logs'], ['get', '/providers/connections'], ['get', '/system/health'], ['get', '/dashboard/admin'],
      ['get', '/approvals/rules'], ['get', '/settings'], ['get', '/reports/financial-summary'],
    ])('an ordinary employee is refused %s %s', async (method, url) => {
      const res = await (seller as any)[method](url);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('refuses writes the account does not allow', async () => {
      expect((await designer.post('/users', { fullName: 'Mallory', email: 'm@test.local', isAdmin: true })).status).toBe(403);
      expect((await designer.patch(`/users/${fx.users.designer.id}`, { credits: 99999 })).status).toBe(403);
      expect((await designer.get(`/credits/users/${fx.users.seller.id}/transactions`)).status).toBe(403);
      expect((await seller.post('/generations', { providerKey: 'magnific', type: 'TEXT_TO_IMAGE', model: 'mock-image', prompt: 'x' }, { 'Idempotency-Key': 'seller-gen-0001' })).status).toBe(403);
      expect((await manager.put('/settings/credits.unitCost', { value: { amount: 0, currency: 'USD' } })).status).toBe(403);
    });

    it('a view-only account cannot change anything', async () => {
      expect((await auditor.get('/audit-logs')).status).toBe(200);
      expect((await auditor.get('/subscriptions')).status).toBe(200);
      expect((await auditor.post('/subscriptions', {})).status).toBe(403);
      expect((await auditor.post(`/users/${fx.users.seller.id}/status`, { status: 'SUSPENDED' })).status).toBe(403);
      expect((await auditor.post('/approvals/rules', { name: 'x', type: 'DOWNLOAD' })).status).toBe(403);
    });

    it('rejects unknown and mass-assignment fields', async () => {
      const res = await admin.post('/users', { fullName: 'Extra Field', email: 'extra@test.local', organizationId: 'other-org', tokenVersion: 99, passwordHash: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect((await designer.patch('/users/me/profile', { isAdmin: true })).status).toBe(400);
      expect((await admin.post('/users', { fullName: 'Bad Key', email: 'bad@test.local', permissions: ['does.not.exist'] })).status).toBe(400);
    });

    it('companies, departments, projects and roles are gone', async () => {
      for (const path of ['/companies', '/departments', '/projects', '/roles', '/credits/accounts', '/credits/budgets']) expect([path, (await admin.get(path)).status]).toEqual([path, 404]);
    });
  });

  describe('managing accounts', () => {
    it('creates an account with its access, credits and limits in one step', async () => {
      const res = await admin.post('/users', { fullName: 'New Person', email: 'New.Person@test.local', permissions: ['resources.search', 'downloads.request', 'downloads.execute', 'providers.freepik.access'], credits: 40, monthlyCredits: 60, dailyDownloadLimit: 5 });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ email: 'new.person@test.local', isAdmin: false, dailyDownloadLimit: 5, credits: { available: 40, monthlyCredits: 60 } });
      expect(res.body.employeeId).toMatch(/^EMP-\d+$/);
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
      const person = await Client.login(app, 'new.person@test.local', res.body.temporaryPassword);
      expect((await person.get('/credits/me')).body.available ?? null).not.toBe(0);
    });

    it('only administrators can create administrators, and nobody grants what they do not hold', async () => {
      const refused = [
        await hr.post('/users', { fullName: 'Root', email: 'root@test.local', isAdmin: true }),
        await hr.patch(`/users/${fx.users.seller.id}`, { isAdmin: true }),
        await hr.patch(`/users/${fx.users.seller.id}`, { permissions: [...ACCESS.requester, 'settings.manage'] }),
        await hr.patch(`/users/${fx.users.seller.id}`, { credits: 5000 }),
        await hr.post('/users', { fullName: 'Rich', email: 'rich@test.local', credits: 5000 }),
      ];
      expect(refused.map((r) => r.status)).toEqual([403, 403, 403, 403, 403]);
      const seller = await prisma.user.findUniqueOrThrow({ where: { id: fx.users.seller.id } });
      expect(seller.isAdmin).toBe(false);
      expect(seller.permissions).not.toContain('settings.manage');
      expect(await prisma.user.count({ where: { email: { in: ['root@test.local', 'rich@test.local'] } } })).toBe(0);
      expect((await hr.patch(`/users/${fx.users.seller.id}`, { permissions: [...ACCESS.requester, 'licenses.view'] })).status).toBe(200);
    });

    it('an account manager cannot take over an account with wider access', async () => {
      for (const target of [fx.users.admin.id, fx.users.finance.id]) {
        for (const res of [
          await hr.patch(`/users/${target}`, { email: 'hijack@test.local' }), await hr.post(`/users/${target}/reset-password`),
          await hr.post(`/users/${target}/status`, { status: 'SUSPENDED' }), await hr.post(`/users/${target}/reset-2fa`),
        ]) expect(res.status).toBe(403);
      }
      const untouched = await prisma.user.findUniqueOrThrow({ where: { id: fx.users.admin.id } });
      expect(untouched).toMatchObject({ email: 'admin@test.local', status: 'ACTIVE', mustChangePassword: false });
    });

    it('nobody changes their own access', async () => {
      expect((await hr.patch(`/users/${fx.users.hr.id}`, { permissions: ALL_PERMISSION_KEYS })).status).toBe(403);
      expect((await admin.patch(`/users/${fx.users.admin.id}`, { isAdmin: false })).status).toBe(403);
      expect((await hr.patch(`/users/${fx.users.hr.id}`, { dailyDownloadLimit: 1000 })).status).toBe(403);
      expect((await admin.patch(`/users/${fx.users.admin.id}`, { credits: 500 })).body.credits.available).toBe(500);
    });

    it('a change applies on the very next request and is audited', async () => {
      const now = (await prisma.user.findUniqueOrThrow({ where: { id: fx.users.designer2.id } })).permissions;
      expect((await designer2.get('/users')).status).toBe(403);
      expect((await admin.patch(`/users/${fx.users.designer2.id}`, { permissions: [...now, 'employees.view'] })).status).toBe(200);
      const list = await designer2.get('/users');
      expect(list.status).toBe(200);
      expect(list.body.data.every((u: any) => u.credits === null)).toBe(true); // balances need their own permission
      expect((await admin.patch(`/users/${fx.users.designer2.id}`, { permissions: now })).status).toBe(200);
      expect((await designer2.get('/users')).status).toBe(403);
      expect(await prisma.auditLog.count({ where: { action: 'employee.access_changed', targetId: fx.users.designer2.id } })).toBe(2);
    });
  });

  describe('whose records an account sees', () => {
    it('an ordinary account only sees its own downloads and jobs, even when asking for everything', async () => {
      const mine = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-1', resourceType: 'photo' }, { 'Idempotency-Key': 'designer-dl-00001' });
      expect(mine.status).toBe(201);
      const gen = await designer.post('/generations', { providerKey: 'magnific', type: 'TEXT_TO_IMAGE', model: 'mock-image', prompt: 'a harbour' }, { 'Idempotency-Key': 'designer-own-00001' });
      expect(gen.status).toBe(201);
      const all = await designer2.get('/downloads?view=all&pageSize=100');
      expect(all.status).toBe(200);
      expect(all.body.data.map((d: any) => d.id)).not.toContain(mine.body.request.id);
      expect((await designer2.get('/generations?view=all&pageSize=100')).body.data.map((g: any) => g.id)).not.toContain(gen.body.job.id);
      expect((await designer2.get(`/downloads/${mine.body.request.id}`)).status).toBe(404);
      expect((await designer2.get(`/generations/${gen.body.job.id}`)).status).toBe(404);
      expect((await designer2.post(`/downloads/${mine.body.request.id}/execute`)).status).toBe(404);
      const mgr = await manager.get('/downloads?view=all&pageSize=100');
      expect(mgr.body.data.map((d: any) => d.id)).toContain(mine.body.request.id);
      expect((await finance.get(`/generations/${gen.body.job.id}`)).status).toBe(200);
    });

    it('never reaches another organization', async () => {
      const org = await prisma.organization.create({ data: { name: 'Other Org', slug: 'other-org' } });
      const company = await prisma.company.create({ data: { organizationId: org.id, name: 'Other', slug: 'other' } });
      const outsider = await prisma.user.create({ data: { organizationId: org.id, companyId: company.id, employeeId: 'O-1', fullName: 'Outsider', email: 'outsider@other.local', passwordHash: 'x' } });
      expect((await admin.get('/users?pageSize=100')).body.data.map((u: any) => u.id)).not.toContain(outsider.id);
      for (const res of [await admin.get(`/users/${outsider.id}`), await admin.patch(`/users/${outsider.id}`, { credits: 5 }), await admin.post(`/users/${outsider.id}/reset-password`), await admin.get(`/credits/users/${outsider.id}/transactions`)]) expect(res.status).toBe(404);
    });
  });

  it('never returns provider credentials through the API', async () => {
    const created = await admin.post('/providers/connections', { providerKey: 'freepik', mode: 'LIVE', name: 'Live key test' });
    expect(created.status).toBe(201);
    const secret = 'FPSX-super-secret-key-0123456789';
    const set = await admin.put(`/providers/connections/${created.body.id}/credentials`, { apiKey: secret });
    expect(set.status).toBe(200);
    const list = await admin.get('/providers/connections');
    expect(JSON.stringify([set.body, list.body])).not.toContain(secret);
    expect(JSON.stringify(list.body)).not.toContain('credentialsEnc');
    const row = await prisma.providerConnection.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(row.credentialsEnc).toBeTruthy();
    expect(row.credentialsEnc).not.toContain(secret);
    const audit = await prisma.auditLog.findMany({ where: { targetId: created.body.id } });
    expect(JSON.stringify(audit)).not.toContain(secret);
  });
});
