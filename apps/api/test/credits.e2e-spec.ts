import { INestApplication } from '@nestjs/common';
import { CreditsService } from '../src/credits/credits.service';
import { Client, closeApp, createApp, Fixture, prisma, seedFixture } from './helpers';

describe('Credit accounting', () => {
  let app: INestApplication;
  let fx: Fixture;
  let credits: CreditsService;
  beforeAll(async () => {
    fx = await seedFixture();
    app = await createApp();
    credits = app.get(CreditsService);
  });
  afterAll(() => closeApp(app));

  const input = (amount: number, ref: string) => ({
    organizationId: fx.organization.id, companyId: fx.alpha.id, departmentId: fx.departments.alphaDesign.id, userId: fx.users.designer.id, projectId: null,
    amount, providerKey: 'magnific', referenceType: 'Test', referenceId: ref,
  });
  const acct = (id: string) => prisma.creditAccount.findUniqueOrThrow({ where: { id } });

  it('reserves along the whole hierarchy and settles the actual cost', async () => {
    const g = await credits.reserve(input(100, 'r1'));
    expect(g).toBeTruthy();
    for (const id of [fx.accounts.designer.id, fx.accounts.alphaDesign.id, fx.accounts.alpha.id, fx.accounts.org.id]) expect((await acct(id)).reserved).toBe(100);
    expect((await acct(fx.accounts.beta.id)).reserved).toBe(0); // other company untouched
    await credits.settle(g, 80, { confirmed: false });
    const a = await acct(fx.accounts.designer.id);
    expect(a.balance).toBe(920);
    expect(a.reserved).toBe(0);
    expect((await acct(fx.accounts.org.id)).balance).toBe(100_000 - 80);
    const settlement = await prisma.creditTransaction.findFirstOrThrow({ where: { groupId: g!, type: 'SETTLEMENT', accountId: fx.accounts.designer.id } });
    expect(settlement.amount).toBe(-80);
    expect(settlement.isEstimate).toBe(true); // not provider-confirmed → stays flagged as an estimate
  });

  it('settle and release are idempotent (no double charge, no double release)', async () => {
    const before = (await acct(fx.accounts.designer.id)).balance;
    const g = await credits.reserve(input(50, 'r2'));
    await Promise.all([credits.settle(g, 50, { confirmed: true }), credits.settle(g, 50, { confirmed: true }), credits.settle(g, 50, { confirmed: true })]);
    await credits.release(g);
    const a = await acct(fx.accounts.designer.id);
    expect(a.balance).toBe(before - 50);
    expect(a.reserved).toBe(0);
    expect(await prisma.creditTransaction.count({ where: { groupId: g!, type: 'SETTLEMENT', accountId: a.id } })).toBe(1);

    const g2 = await credits.reserve(input(30, 'r3'));
    await Promise.all([credits.release(g2), credits.release(g2)]);
    await credits.settle(g2, 30);
    const b = await acct(fx.accounts.designer.id);
    expect(b.balance).toBe(before - 50);
    expect(b.reserved).toBe(0);
  });

  it('never oversells under concurrency: 40 parallel reservations against a 200-credit balance', async () => {
    await prisma.creditAccount.update({ where: { id: fx.accounts.designer.id }, data: { balance: 200, reserved: 0 } });
    const results = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => credits.reserve(input(10, `c${i}`))));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(20);
    expect(failed).toHaveLength(20);
    expect(failed.every((f) => f.reason.code === 'INSUFFICIENT_CREDITS')).toBe(true);
    const a = await acct(fx.accounts.designer.id);
    expect(a.reserved).toBe(200);
    expect(a.balance).toBe(200);
    // Parent levels carry exactly the same reservations — nothing leaked from the 20 rejected attempts.
    expect((await acct(fx.accounts.alphaDesign.id)).reserved).toBe(200);
    await Promise.all(ok.map((r) => credits.release((r as PromiseFulfilledResult<string>).value)));
    expect((await acct(fx.accounts.designer.id)).reserved).toBe(0);
    expect((await acct(fx.accounts.org.id)).reserved).toBe(0);
  });

  it('enforces a daily limit atomically under concurrency', async () => {
    await prisma.creditAccount.update({ where: { id: fx.accounts.designer.id }, data: { balance: 10_000, dailyLimit: 0 } });
    const usedToday = await credits.usedSince(fx.accounts.designer.id, CreditsService.startOfDay());
    await prisma.creditAccount.update({ where: { id: fx.accounts.designer.id }, data: { dailyLimit: usedToday + 50 } });
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => credits.reserve(input(10, `d${i}`))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.code).toBe('DAILY_LIMIT_REACHED');
    await prisma.creditAccount.update({ where: { id: fx.accounts.designer.id }, data: { dailyLimit: null } });
  });

  it('blocks spending when a parent level is exhausted even if the employee has balance', async () => {
    const dept = await acct(fx.accounts.alphaDesign.id);
    await prisma.creditAccount.update({ where: { id: dept.id }, data: { balance: dept.reserved + 5 } });
    await expect(credits.reserve(input(10, 'p1'))).rejects.toMatchObject({ code: 'INSUFFICIENT_CREDITS', details: { level: 'DEPARTMENT' } });
    await prisma.creditAccount.update({ where: { id: dept.id }, data: { balance: 10_000 } });
  });

  it('refuses spending when no allocation exists at any level', async () => {
    await expect(credits.reserve({ ...input(1, 'n1'), organizationId: 'org-x', companyId: 'no-company', departmentId: null, userId: 'no-user' })).rejects.toMatchObject({ code: 'NO_CREDIT_ALLOCATION' });
  });

  it('expires only the unused part of a temporary allocation', async () => {
    const a = await prisma.creditAccount.create({ data: { organizationId: fx.organization.id, ownerType: 'USER', ownerId: fx.users.designer2.id, balance: 0 } });
    await credits.allocate(a.id, 100, fx.users.admin.id, 'Campaign burst', { expiresAt: new Date(Date.now() + 60_000) });
    const g = await credits.reserve({ ...input(30, 't1'), userId: fx.users.designer2.id });
    await credits.settle(g, 30, { confirmed: true });
    await credits.expireTemporaryAllocations(new Date(Date.now() + 120_000));
    expect((await acct(a.id)).balance).toBe(0);
    const exp = await prisma.creditTransaction.findFirstOrThrow({ where: { accountId: a.id, type: 'EXPIRATION' } });
    expect(exp.amount).toBe(-70);
    await credits.expireTemporaryAllocations(new Date(Date.now() + 180_000)); // idempotent
    expect(await prisma.creditTransaction.count({ where: { accountId: a.id, type: 'EXPIRATION' } })).toBe(1);
  });

  it('transfers atomically and never below zero', async () => {
    const from = await acct(fx.accounts.beta.id);
    const to = await acct(fx.accounts.alpha.id);
    await credits.transfer(from.id, to.id, 1000, fx.users.admin.id, 'Rebalance');
    expect((await acct(from.id)).balance).toBe(from.balance - 1000);
    expect((await acct(to.id)).balance).toBe(to.balance + 1000);
    await expect(credits.transfer(from.id, to.id, 10_000_000, fx.users.admin.id, 'Too much')).rejects.toMatchObject({ code: 'INSUFFICIENT_UNRESERVED_BALANCE' });
    expect((await acct(from.id)).balance).toBe(from.balance - 1000);
  });

  it('keeps the ledger consistent: every account balance equals the sum of its ledger amounts plus its opening balance', async () => {
    const opening: Record<string, number> = { [fx.accounts.beta.id]: 5_000, [fx.accounts.org.id]: 100_000 };
    for (const [id, open] of Object.entries(opening)) {
      const sum = (await prisma.creditTransaction.aggregate({ where: { accountId: id }, _sum: { amount: true } }))._sum.amount ?? 0;
      expect((await acct(id)).balance).toBe(open + sum);
    }
  });

  it('the ledger and the audit log are append-only at database level', async () => {
    const tx = await prisma.creditTransaction.findFirstOrThrow({ where: { type: 'SETTLEMENT' } });
    await expect(prisma.creditTransaction.update({ where: { id: tx.id }, data: { amount: 0 } })).rejects.toThrow(/immutable/);
    await expect(prisma.creditTransaction.delete({ where: { id: tx.id } })).rejects.toThrow(/append-only/);
    const closed = await prisma.creditTransaction.findFirstOrThrow({ where: { type: 'RESERVATION', reservationStatus: 'SETTLED' } });
    await expect(prisma.creditTransaction.update({ where: { id: closed.id }, data: { reservationStatus: 'OPEN' } })).rejects.toThrow(/closed reservation/);
    const log = await prisma.auditLog.create({ data: { organizationId: fx.organization.id, action: 'test.event', actorEmail: 'test' } });
    await expect(prisma.auditLog.update({ where: { id: log.id }, data: { action: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: log.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.creditAccount.update({ where: { id: fx.accounts.beta.id }, data: { balance: -1 } })).rejects.toThrow();
  });

  it('exposes allocation, adjustment and the ledger over the API with audit entries', async () => {
    const finance = await Client.login(app, 'finance@test.local');
    const before = (await acct(fx.accounts.beta.id)).balance;
    const alloc = await finance.post(`/credits/accounts/${fx.accounts.beta.id}/allocate`, { amount: 250, reason: 'Quarterly top-up' });
    expect(alloc.status).toBeLessThan(300);
    const adj = await finance.post(`/credits/accounts/${fx.accounts.beta.id}/adjust`, { delta: -50, reason: 'Correction after reconciliation' });
    expect(adj.status).toBeLessThan(300);
    expect((await acct(fx.accounts.beta.id)).balance).toBe(before + 200);
    const tooMuch = await finance.post(`/credits/accounts/${fx.accounts.beta.id}/adjust`, { delta: -10_000_000, reason: 'Would go negative' });
    expect(tooMuch.status).toBeGreaterThanOrEqual(400);
    const ledger = await finance.get(`/credits/accounts/${fx.accounts.beta.id}/transactions`);
    expect(ledger.status).toBe(200);
    expect(ledger.body.data.map((t: any) => t.type)).toEqual(expect.arrayContaining(['ALLOCATION', 'ADJUSTMENT']));
    const audit = await prisma.auditLog.findMany({ where: { action: { startsWith: 'credits.' }, targetId: fx.accounts.beta.id } });
    expect(audit.length).toBeGreaterThanOrEqual(2);
    const me = await (await Client.login(app, 'designer@test.local')).get('/credits/me');
    expect(me.status).toBe(200);
    expect(me.body.levels.map((l: any) => l.level)).toEqual(expect.arrayContaining(['USER', 'DEPARTMENT', 'COMPANY', 'ORGANIZATION']));
  });
});
