import { INestApplication } from '@nestjs/common';
import { Client, closeApp, createApp, Fixture, prisma, seedFixture } from './helpers';

describe('RBAC and tenant isolation', () => {
  let app: INestApplication;
  let fx: Fixture;
  let admin: Client, alphaAdmin: Client, betaAdmin: Client, manager: Client, designer: Client, seller: Client, auditor: Client, betaDesigner: Client;
  beforeAll(async () => {
    fx = await seedFixture();
    app = await createApp();
    [admin, alphaAdmin, betaAdmin, manager, designer, seller, auditor, betaDesigner] = await Promise.all(
      ['admin', 'alpha.admin', 'beta.admin', 'manager', 'designer', 'seller', 'auditor', 'beta.designer'].map((n) => Client.login(app, `${n}@test.local`)),
    );
  });
  afterAll(() => closeApp(app));

  describe('permission enforcement on the backend', () => {
    it.each([
      ['get', '/users'], ['get', '/audit-logs'], ['get', '/providers/connections'], ['get', '/system/health'], ['get', '/dashboard/admin'],
      ['get', '/credits/accounts'], ['get', '/approvals/rules'], ['get', '/settings'], ['get', '/reports/financial-summary'],
    ])('an ordinary employee is refused %s %s', async (method, url) => {
      const res = await (seller as any)[method](url);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('refuses writes the role does not allow', async () => {
      expect((await designer.post('/users', { employeeId: 'X1', fullName: 'Mallory', email: 'm@test.local', companyId: fx.alpha.id, roleKeys: ['super_admin'] })).status).toBe(403);
      expect((await designer.post('/companies', { name: 'Shadow Co' })).status).toBe(403);
      expect((await designer.post(`/credits/accounts/${fx.accounts.designer.id}/allocate`, { amount: 99999, reason: 'self service' })).status).toBe(403);
      expect((await seller.post('/generations', { providerKey: 'magnific', type: 'TEXT_TO_IMAGE', model: 'mock-image', prompt: 'x' }, { 'Idempotency-Key': 'seller-gen-0001' })).status).toBe(403);
      expect((await manager.put('/settings/credits.unitCost', { value: { amount: 0, currency: 'USD' } })).status).toBe(403);
    });

    it('the auditor role is read-only', async () => {
      expect((await auditor.get('/audit-logs')).status).toBe(200);
      expect((await auditor.get('/subscriptions')).status).toBe(200);
      expect((await auditor.post('/subscriptions', {})).status).toBe(403);
      expect((await auditor.post(`/users/${fx.users.seller.id}/status`, { status: 'SUSPENDED' })).status).toBe(403);
      expect((await auditor.post('/approvals/rules', { name: 'x', type: 'DOWNLOAD' })).status).toBe(403);
    });

    it('rejects unknown and mass-assignment fields', async () => {
      const res = await admin.post('/users', { employeeId: 'X2', fullName: 'Extra Field', email: 'extra@test.local', companyId: fx.alpha.id, roleKeys: ['employee'], organizationId: 'other-org', tokenVersion: 99, passwordHash: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      const profile = await designer.patch('/users/me/profile', { status: 'ACTIVE', roleKeys: ['super_admin'] });
      expect(profile.status).toBe(400);
    });
  });

  describe('company isolation', () => {
    it('a company administrator only lists their own company', async () => {
      const users = await alphaAdmin.get('/users?pageSize=100');
      expect(users.status).toBe(200);
      expect(users.body.data.length).toBeGreaterThan(0);
      expect(users.body.data.every((u: any) => (u.companyId ?? u.company?.id) === fx.alpha.id)).toBe(true);
      const companies = await alphaAdmin.get('/companies');
      const list = companies.body.data ?? companies.body;
      expect(list.map((c: any) => c.id)).toEqual([fx.alpha.id]);
      const projects = await alphaAdmin.get('/projects?pageSize=100');
      expect(projects.body.data.map((p: any) => p.id)).toEqual([fx.alphaProject.id]);
      const accounts = await alphaAdmin.get('/credits/accounts?pageSize=100');
      expect(accounts.body.data.map((a: any) => a.id)).not.toContain(fx.accounts.beta.id);
    });

    it('cross-company object access answers 404 (no existence disclosure)', async () => {
      for (const res of [
        await alphaAdmin.get(`/users/${fx.users.betaDesigner.id}`),
        await alphaAdmin.get(`/projects/${fx.betaProject.id}`),
        await alphaAdmin.get(`/credits/accounts/${fx.accounts.beta.id}/transactions`),
        await alphaAdmin.patch(`/users/${fx.users.betaDesigner.id}`, { jobTitle: 'Hijacked' }),
        await alphaAdmin.post(`/users/${fx.users.betaDesigner.id}/status`, { status: 'SUSPENDED' }),
        await alphaAdmin.post(`/users/${fx.users.betaDesigner.id}/reset-password`),
        await alphaAdmin.post(`/credits/accounts/${fx.accounts.beta.id}/allocate`, { amount: 10, reason: 'cross tenant' }),
      ]) expect([403, 404]).toContain(res.status);
      expect((await alphaAdmin.get(`/users/${fx.users.betaDesigner.id}`)).status).toBe(404);
      const untouched = await prisma.user.findUniqueOrThrow({ where: { id: fx.users.betaDesigner.id } });
      expect(untouched.status).toBe('ACTIVE');
      expect(untouched.jobTitle).toBeNull();
    });

    it('a company administrator cannot create or move people into another company', async () => {
      const create = await alphaAdmin.post('/users', { employeeId: 'X3', fullName: 'Planted User', email: 'planted@test.local', companyId: fx.beta.id, roleKeys: ['employee'] });
      expect([403, 404]).toContain(create.status);
      const move = await alphaAdmin.patch(`/users/${fx.users.seller.id}`, { companyId: fx.beta.id });
      expect([400, 403, 404]).toContain(move.status);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: fx.users.seller.id } })).companyId).toBe(fx.alpha.id);
    });

    it('prevents privilege escalation through role assignment', async () => {
      const grant = await alphaAdmin.patch(`/users/${fx.users.seller.id}`, { roleKeys: ['super_admin'] });
      expect(grant.status).toBe(403);
      const self = await alphaAdmin.patch(`/users/${fx.users.alphaAdmin.id}`, { roleKeys: ['super_admin'] });
      expect(self.status).toBe(403);
      const roles = await prisma.userRole.findMany({ where: { userId: { in: [fx.users.seller.id, fx.users.alphaAdmin.id] } }, include: { role: true } });
      expect(roles.map((r) => r.role.key)).not.toContain('super_admin');
      // company_admin lacks roles.manage entirely
      expect((await alphaAdmin.post('/roles', { name: 'Root', scope: 'ORGANIZATION', permissions: ['settings.manage'] })).status).toBe(403);
    });

    it('employees of one company cannot use or see another company\'s projects, assets or jobs', async () => {
      const gen = await designer.post('/generations', { providerKey: 'magnific', type: 'TEXT_TO_IMAGE', model: 'mock-image', prompt: 'a lighthouse', projectId: fx.betaProject.id }, { 'Idempotency-Key': 'cross-project-0001' });
      expect([403, 404]).toContain(gen.status);
      const own = await betaDesigner.post('/generations', { providerKey: 'magnific', type: 'TEXT_TO_IMAGE', model: 'mock-image', prompt: 'a harbour', projectId: fx.betaProject.id }, { 'Idempotency-Key': 'beta-own-000001' });
      expect(own.status).toBe(201);
      expect((await designer.get(`/generations/${own.body.job.id}`)).status).toBe(404);
      expect((await manager.get(`/generations/${own.body.job.id}`)).status).toBe(404);
      expect((await alphaAdmin.get(`/generations/${own.body.job.id}`)).status).toBe(404);
      expect((await betaAdmin.get(`/generations/${own.body.job.id}`)).status).toBe(200);
      const listed = await alphaAdmin.get('/generations?view=all&pageSize=100');
      expect(listed.body.data.map((g: any) => g.id)).not.toContain(own.body.job.id);
    });
  });

  describe('department and self scope', () => {
    it('a department manager sees only their department', async () => {
      const res = await manager.get('/users?pageSize=100');
      expect(res.status).toBe(200);
      const ids = res.body.data.map((u: any) => u.id);
      expect(ids).toContain(fx.users.designer.id);
      expect(ids).not.toContain(fx.users.seller.id);
      expect(ids).not.toContain(fx.users.betaDesigner.id);
    });

    it('a designer only sees their own downloads and jobs, even when asking for everything', async () => {
      const mine = await designer.post('/downloads', { providerKey: 'freepik', resourceId: 'mock-photo-1', resourceType: 'photo', projectId: fx.alphaProject.id }, { 'Idempotency-Key': 'designer-dl-00001' });
      expect(mine.status).toBe(201);
      const other = await Client.login(app, 'designer2@test.local');
      const all = await other.get('/downloads?view=all&pageSize=100');
      expect(all.status).toBe(200);
      expect(all.body.data.map((d: any) => d.id)).not.toContain(mine.body.request.id);
      expect((await other.get(`/downloads/${mine.body.request.id}`)).status).toBe(404);
      expect((await other.post(`/downloads/${mine.body.request.id}/execute`)).status).toBe(404);
      // their manager can see it
      const mgr = await manager.get('/downloads?view=all&pageSize=100');
      expect(mgr.body.data.map((d: any) => d.id)).toContain(mine.body.request.id);
    });
  });

  describe('roles', () => {
    it('lets a super administrator create a custom role but never modify permissions of an unknown key', async () => {
      const bad = await admin.post('/roles', { name: 'Broken', scope: 'SELF', permissions: ['does.not.exist'] });
      expect(bad.status).toBe(400);
      const ok = await admin.post('/roles', { name: 'Brand Guardian', scope: 'COMPANY', permissions: ['assets.view', 'assets.manage', 'licenses.view'] });
      expect(ok.status).toBe(201);
      const del = await admin.delete(`/roles/${fx.roles.get('super_admin')}`);
      expect([400, 403, 409]).toContain(del.status); // system roles cannot be deleted
    });

    it('permission changes take effect on the very next request', async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { key: 'employee' }, include: { permissions: { include: { permission: true } } } });
      expect((await seller.get('/licenses')).status).toBe(403);
      const res = await admin.put(`/roles/${role.id}`, { name: role.name, scope: role.scope, permissions: [...role.permissions.map((p) => p.permission.key), 'licenses.view'] });
      expect(res.status).toBe(200);
      expect((await seller.get('/licenses')).status).toBe(200);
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
