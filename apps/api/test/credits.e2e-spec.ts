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
    organizationId: fx.organization.id, userId: fx.users.designer.id,
    amount, providerKey: 'magnific', referenceType: 'Test', referenceId: ref,
  });
  const acct = (id: string) => prisma.creditAccount.findUniqueOrThrow({ where: { id } });

  it('reserves on the user account and settles the actual cost', async () => {
    const g = await credits.reserve(input(100, 'r1'));
    expect(g).toBeTruthy();
    expect((await acct(fx.accounts.designer.id)).reserved).toBe(100);
    expect((await acct(fx.accounts.seller.id)).reserved).toBe(0); // other people untouched
    await credits.settle(g, 80, { confirmed: false });
    const a = await acct(fx.accounts.designer.id);
    expect(a.balance).toBe(920);
    expect(a.reserved).toBe(0);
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
    await Promise.all(ok.map((r) => credits.release((r as PromiseFulfilledResult<string>).value)));
    expect((await acct(fx.accounts.designer.id)).reserved).toBe(0);
  });

  it('ignores balances left over from the former company level', async () => {
    await prisma.creditAccount.update({ where: { id: fx.accounts.designer.id }, data: { balance: 5 } });
    await prisma.creditAccount.create({ data: { organizationId: fx.organization.id, ownerType: 'COMPANY', ownerId: fx.company.id, balance: 10_000 } });
    await expect(credits.reserve(input(10, 'p1'))).rejects.toMatchObject({ code: 'INSUFFICIENT_CREDITS', details: { available: 5, required: 10 } });
  });

  it('refuses spending when the account has no credits yet', async () => {
    await expect(credits.reserve({ ...input(1, 'n1'), userId: fx.users.auditor.id })).rejects.toMatchObject({ code: 'NO_CREDIT_ALLOCATION' });
  });

  it('expires only the unused part of a temporary allocation', async () => {
    const a = await prisma.creditAccount.update({ where: { id: fx.accounts.designer2.id }, data: { balance: 0 } });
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

  it('the ledger and the audit log are append-only at database level', async () => {
    const tx = await prisma.creditTransaction.findFirstOrThrow({ where: { type: 'SETTLEMENT' } });
    await expect(prisma.creditTransaction.update({ where: { id: tx.id }, data: { amount: 0 } })).rejects.toThrow(/immutable/);
    await expect(prisma.creditTransaction.delete({ where: { id: tx.id } })).rejects.toThrow(/append-only/);
    const closed = await prisma.creditTransaction.findFirstOrThrow({ where: { type: 'RESERVATION', reservationStatus: 'SETTLED' } });
    await expect(prisma.creditTransaction.update({ where: { id: closed.id }, data: { reservationStatus: 'OPEN' } })).rejects.toThrow(/closed reservation/);
    const log = await prisma.auditLog.create({ data: { organizationId: fx.organization.id, action: 'test.event', actorEmail: 'test' } });
    await expect(prisma.auditLog.update({ where: { id: log.id }, data: { action: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: log.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.creditAccount.update({ where: { id: fx.accounts.seller.id }, data: { balance: -1 } })).rejects.toThrow();
  });

  describe('set directly on the user account', () => {
    let finance: Client, admin: Client;
    const available = async (id: string) => { const a = await acct(id); return a.balance - a.reserved; };
    beforeAll(async () => { [finance, admin] = await Promise.all(['finance', 'admin'].map((n) => Client.login(app, `${n}@test.local`))); });

    it('sets the spendable balance, keeps reservations and records the difference in the ledger', async () => {
      const id = fx.accounts.seller.id;
      const g = await credits.reserve({ ...input(30, 's1'), userId: fx.users.seller.id });
      const res = await admin.patch(`/users/${fx.users.seller.id}`, { credits: 250 });
      expect(res.status).toBe(200);
      expect(res.body.credits).toMatchObject({ available: 250, reserved: 30, balance: 280 });
      await credits.settle(g, 30, { confirmed: true });
      expect(await available(id)).toBe(250);
      expect((await admin.patch(`/users/${fx.users.seller.id}`, { credits: 0 })).body.credits.available).toBe(0);
      expect((await admin.patch(`/users/${fx.users.seller.id}`, { credits: -5 })).status).toBe(400);
      const ledger = await finance.get(`/credits/users/${fx.users.seller.id}/transactions`);
      expect(ledger.status).toBe(200);
      expect(ledger.body.data.filter((t: any) => ['ALLOCATION', 'ADJUSTMENT'].includes(t.type)).map((t: any) => t.amount)).toEqual([-250, 180]);
      expect(await prisma.auditLog.count({ where: { action: 'credits.set', targetId: fx.users.seller.id } })).toBe(2);
      const sum = (await prisma.creditTransaction.aggregate({ where: { accountId: id }, _sum: { amount: true } }))._sum.amount ?? 0;
      expect((await acct(id)).balance).toBe(100 + sum); // opening balance + ledger
    });

    it('a balance set by hand is not reduced by an older temporary allocation expiring later', async () => {
      const id = fx.accounts.manager.id;
      await credits.allocate(id, 100, fx.users.admin.id, 'Burst', { expiresAt: new Date(Date.now() + 60_000) });
      await admin.patch(`/users/${fx.users.manager.id}`, { credits: 400 });
      await credits.expireTemporaryAllocations(new Date(Date.now() + 120_000));
      expect(await available(id)).toBe(400);
    });

    it('monthly credits start with the next month and replace what is left', async () => {
      const id = fx.accounts.manager.id;
      expect((await admin.patch(`/users/${fx.users.manager.id}`, { monthlyCredits: 90 })).body.credits).toMatchObject({ available: 400, monthlyCredits: 90 });
      await credits.runMonthlyCycle();
      expect(await available(id)).toBe(400);
      const now = new Date();
      const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
      await credits.runMonthlyCycle(nextMonth);
      await credits.runMonthlyCycle(nextMonth);
      expect(await available(id)).toBe(90);
    });

    it('an approved request adds credits to the person who asked', async () => {
      const designer = await Client.login(app, 'designer@test.local');
      const before = (await designer.get('/credits/me')).body.available;
      const request = await designer.post('/credits/requests', { amount: 70, justification: 'Extra banners this week' });
      expect(request.status).toBe(201);
      expect((await designer.get('/credits/me')).body.available).toBe(before);
      expect((await finance.post(`/approvals/${request.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(200);
      expect((await designer.get('/credits/me')).body.available).toBe(before + 70);
    });
  });
});
