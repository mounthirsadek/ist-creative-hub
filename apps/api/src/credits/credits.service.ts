import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AppError } from '../common/http';
import { creditEvents } from '../common/metrics';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

type Tx = Prisma.TransactionClient;

export interface ReserveInput {
  organizationId: string;
  userId: string;
  amount: number;
  providerKey: string;
  referenceType: string;
  referenceId: string;
}

interface LockedAccount {
  id: string;
  ownerType: string;
  ownerId: string;
  balance: number;
  reserved: number;
  lowBalanceThreshold: number | null;
}

/**
 * Internal credit accounting.
 *
 * Model — every user account has one credit balance, set by an administrator. A spend must fit inside it. Balances
 * are internal allocations; they are never the provider's real balance. Accounts of companies, departments and
 * projects from earlier versions stay in the ledger as history but are no longer charged.
 *
 * Concurrency — all balance changes run inside one database transaction that first takes row locks
 * (`SELECT … FOR UPDATE`, in id order to avoid deadlocks) on every affected account. Two simultaneous
 * requests can therefore never jointly exceed an allocation or a daily / monthly limit.
 *
 * Lifecycle — reserve (estimate) → settle (actual) or release. The ledger is append-only.
 */
@Injectable()
export class CreditsService {
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}

  // ── account helpers ──

  ensureAccount(organizationId: string, userId: string, tx: Tx = this.prisma) {
    return tx.creditAccount.upsert({ where: { ownerType_ownerId: { ownerType: 'USER', ownerId: userId } }, create: { organizationId, ownerType: 'USER', ownerId: userId }, update: {} });
  }

  private async lock(tx: Tx, ids: string[]): Promise<LockedAccount[]> {
    if (!ids.length) return [];
    return tx.$queryRaw<LockedAccount[]>`
      SELECT id, "ownerType", "ownerId", balance, reserved, "lowBalanceThreshold"
      FROM credit_accounts WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  }

  /** Credits committed (open reservations + settled consumption) on an account since `since`. */
  async usedSince(accountId: string, since: Date, tx: Tx = this.prisma): Promise<number> {
    const rows = await tx.$queryRaw<{ used: bigint | number | null }[]>`
      SELECT COALESCE(SUM(CASE
        WHEN type = 'SETTLEMENT' THEN -amount
        WHEN type = 'RESERVATION' AND "reservationStatus" = 'OPEN' THEN "reservedDelta"
        WHEN type = 'REFUND' THEN -amount
        ELSE 0 END), 0) AS used
      FROM credit_transactions WHERE "accountId" = ${accountId} AND "createdAt" >= ${since}`;
    return Number(rows[0]?.used ?? 0);
  }

  static startOfDay(d = new Date()) {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }
  static startOfMonth(d = new Date()) {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  }

  /** A person's balance and this month's consumption. */
  async summary(userId: string) {
    const a = await this.prisma.creditAccount.findUnique({ where: { ownerType_ownerId: { ownerType: 'USER', ownerId: userId } } });
    if (!a) return { accountId: null, balance: 0, reserved: 0, available: 0, monthlyCredits: 0, usedThisMonth: 0, hasAllocation: false };
    return { accountId: a.id, balance: a.balance, reserved: a.reserved, available: a.balance - a.reserved, monthlyCredits: a.monthlyAllocation, usedThisMonth: await this.usedSince(a.id, CreditsService.startOfMonth()), hasAllocation: true };
  }

  // ── reserve / settle / release ──

  /** Reserves `amount` credits on the user's account. Returns the reservation group id (null for zero-cost actions). */
  async reserve(input: ReserveInput): Promise<string | null> {
    if (!Number.isInteger(input.amount) || input.amount < 0) throw new AppError(400, 'INVALID_AMOUNT', 'Credit amount must be a non-negative integer');
    if (input.amount === 0) return null;
    const groupId = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      const own = await tx.creditAccount.findUnique({ where: { ownerType_ownerId: { ownerType: 'USER', ownerId: input.userId } }, select: { id: true } });
      if (!own) throw new AppError(402, 'NO_CREDIT_ALLOCATION', 'There are no credits on your account yet. Ask an administrator to add some.');
      const accounts = await this.lock(tx, [own.id]);
      const available = accounts[0].balance - accounts[0].reserved;
      if (available < input.amount) throw new AppError(402, 'INSUFFICIENT_CREDITS', `Not enough credits on your account (available ${available}, required ${input.amount}).`, { available, required: input.amount });
      for (const a of accounts) {
        await tx.creditAccount.update({ where: { id: a.id }, data: { reserved: { increment: input.amount } } });
        await tx.creditTransaction.create({
          data: {
            accountId: a.id, type: 'RESERVATION', amount: 0, reservedDelta: input.amount, balanceAfter: a.balance, reservedAfter: a.reserved + input.amount,
            reservationStatus: 'OPEN', groupId, referenceType: input.referenceType, referenceId: input.referenceId, providerKey: input.providerKey,
            isEstimate: true, actorId: input.userId, description: 'Estimated cost reserved',
          },
        });
      }
    }, { isolationLevel: 'ReadCommitted', timeout: 15_000 });
    creditEvents.inc({ type: 'reserve' });
    return groupId;
  }

  /**
   * Converts a reservation into consumption. `actual` is what was really consumed; `confirmed` states whether
   * that figure was confirmed by the provider (false = still our own estimate, recorded as such).
   */
  async settle(groupId: string | null | undefined, actual: number, opts: { confirmed?: boolean; description?: string } = {}) {
    if (!groupId) return;
    const touched: LockedAccount[] = [];
    await this.prisma.$transaction(async (tx) => {
      const open = await tx.creditTransaction.findMany({ where: { groupId, type: 'RESERVATION', reservationStatus: 'OPEN' } });
      if (!open.length) return; // already settled or released — idempotent
      const accounts = await this.lock(tx, open.map((r) => r.accountId));
      for (const r of open) {
        const a = accounts.find((x) => x.id === r.accountId)!;
        const claimed = await tx.creditTransaction.updateMany({ where: { id: r.id, reservationStatus: 'OPEN' }, data: { reservationStatus: 'SETTLED' } });
        if (claimed.count !== 1) continue;
        const balanceAfter = a.balance - actual;
        const reservedAfter = a.reserved - r.reservedDelta;
        await tx.creditAccount.update({ where: { id: a.id }, data: { balance: balanceAfter, reserved: reservedAfter } });
        await tx.creditTransaction.create({
          data: {
            accountId: a.id, type: 'SETTLEMENT', amount: -actual, reservedDelta: -r.reservedDelta, balanceAfter, reservedAfter, groupId,
            referenceType: r.referenceType, referenceId: r.referenceId, providerKey: r.providerKey, isEstimate: !opts.confirmed,
            actorId: r.actorId, description: opts.description ?? (opts.confirmed ? 'Consumption confirmed by provider' : 'Consumption settled at internal estimate'),
          },
        });
        touched.push({ ...a, balance: balanceAfter, reserved: reservedAfter });
      }
    }, { timeout: 15_000 });
    creditEvents.inc({ type: 'settle' });
    await this.checkLowBalance(touched);
  }

  /** Releases a reservation without consuming credits (failed, cancelled or rejected actions). */
  async release(groupId: string | null | undefined, description = 'Reservation released') {
    if (!groupId) return;
    await this.prisma.$transaction(async (tx) => {
      const open = await tx.creditTransaction.findMany({ where: { groupId, type: 'RESERVATION', reservationStatus: 'OPEN' } });
      if (!open.length) return;
      const accounts = await this.lock(tx, open.map((r) => r.accountId));
      for (const r of open) {
        const a = accounts.find((x) => x.id === r.accountId)!;
        const claimed = await tx.creditTransaction.updateMany({ where: { id: r.id, reservationStatus: 'OPEN' }, data: { reservationStatus: 'RELEASED' } });
        if (claimed.count !== 1) continue;
        await tx.creditAccount.update({ where: { id: a.id }, data: { reserved: a.reserved - r.reservedDelta } });
        await tx.creditTransaction.create({
          data: { accountId: a.id, type: 'RELEASE', amount: 0, reservedDelta: -r.reservedDelta, balanceAfter: a.balance, reservedAfter: a.reserved - r.reservedDelta, groupId, referenceType: r.referenceType, referenceId: r.referenceId, providerKey: r.providerKey, actorId: r.actorId, description },
        });
      }
    });
    creditEvents.inc({ type: 'release' });
  }

  /** Returns previously settled credits for a reference to every account that was charged. */
  async refund(groupId: string, amount: number, actorId: string, description: string) {
    await this.prisma.$transaction(async (tx) => {
      const settled = await tx.creditTransaction.findMany({ where: { groupId, type: 'SETTLEMENT' } });
      if (!settled.length) throw new AppError(409, 'NOTHING_TO_REFUND', 'No settled consumption found for this reference');
      if (await tx.creditTransaction.count({ where: { groupId, type: 'REFUND' } })) throw new AppError(409, 'ALREADY_REFUNDED', 'This consumption was already refunded');
      const accounts = await this.lock(tx, settled.map((s) => s.accountId));
      for (const s of settled) {
        const a = accounts.find((x) => x.id === s.accountId)!;
        const value = Math.min(amount, -s.amount);
        await tx.creditAccount.update({ where: { id: a.id }, data: { balance: a.balance + value } });
        await tx.creditTransaction.create({ data: { accountId: a.id, type: 'REFUND', amount: value, balanceAfter: a.balance + value, reservedAfter: a.reserved, groupId, referenceType: s.referenceType, referenceId: s.referenceId, providerKey: s.providerKey, actorId, description } });
      }
    });
    creditEvents.inc({ type: 'refund' });
  }

  // ── administration ──

  private async post(tx: Tx, accountId: string, type: 'ALLOCATION' | 'ADJUSTMENT', amount: number, extra: Partial<Prisma.CreditTransactionUncheckedCreateInput> = {}) {
    const [a] = await this.lock(tx, [accountId]);
    if (!a) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'Credit account not found');
    const balanceAfter = a.balance + amount;
    if (amount < 0 && balanceAfter < a.reserved) throw new AppError(409, 'INSUFFICIENT_UNRESERVED_BALANCE', `Only ${a.balance - a.reserved} unreserved credits are available on this account.`);
    await tx.creditAccount.update({ where: { id: a.id }, data: { balance: balanceAfter } });
    return tx.creditTransaction.create({ data: { accountId, type, amount, balanceAfter, reservedAfter: a.reserved, ...extra } });
  }

  async allocate(accountId: string, amount: number, actorId: string | null, description: string, opts: { expiresAt?: Date; referenceType?: string; referenceId?: string } = {}) {
    if (!Number.isInteger(amount) || amount <= 0) throw new AppError(400, 'INVALID_AMOUNT', 'Allocation must be a positive integer');
    const tx = await this.prisma.$transaction((t) => this.post(t, accountId, 'ALLOCATION', amount, { actorId, description, expiresAt: opts.expiresAt, referenceType: opts.referenceType, referenceId: opts.referenceId }));
    creditEvents.inc({ type: 'allocate' });
    return tx;
  }

  /**
   * Sets what a person can spend (`available`) and, optionally, how many credits they start each month with
   * (`monthly`, 0 = no monthly renewal). The difference is posted to the ledger; reserved credits stay reserved.
   */
  async setForUser(organizationId: string, userId: string, input: { available?: number; monthly?: number }, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { id } = await this.ensureAccount(organizationId, userId, tx);
      const [a] = await this.lock(tx, [id]);
      const before = await tx.creditAccount.findUniqueOrThrow({ where: { id } });
      if (input.available !== undefined) {
        const delta = input.available + a.reserved - a.balance;
        if (delta) await this.post(tx, id, delta > 0 ? 'ALLOCATION' : 'ADJUSTMENT', delta, { actorId, description: `Balance set to ${input.available} by an administrator` });
        // The new figure is final: temporary credits granted earlier no longer expire out of it.
        const temporary = await tx.creditTransaction.findMany({ where: { accountId: id, type: 'ALLOCATION', expiresAt: { not: null } }, select: { id: true } });
        const closed = await tx.creditTransaction.findMany({ where: { accountId: id, type: 'EXPIRATION', referenceType: 'CreditTransaction', referenceId: { in: temporary.map((t) => t.id) } }, select: { referenceId: true } });
        for (const t of temporary) {
          if (closed.some((c) => c.referenceId === t.id)) continue;
          await tx.creditTransaction.create({ data: { accountId: id, type: 'EXPIRATION', amount: 0, balanceAfter: input.available + a.reserved, reservedAfter: a.reserved, referenceType: 'CreditTransaction', referenceId: t.id, actorId, description: 'Replaced by the balance an administrator set' } });
        }
      }
      if (input.monthly && !before.monthlyAllocation) {
        // Renewal starts next month; without this marker the hourly catch-up would replace the balance right away.
        const period = new Date().toISOString().slice(0, 7);
        const balance = input.available === undefined ? a.balance : input.available + a.reserved;
        if (!(await tx.creditTransaction.count({ where: { accountId: id, type: 'ALLOCATION', referenceType: 'MonthlyCycle', referenceId: period } }))) {
          await tx.creditTransaction.create({ data: { accountId: id, type: 'ALLOCATION', amount: 0, balanceAfter: balance, reservedAfter: a.reserved, referenceType: 'MonthlyCycle', referenceId: period, actorId, description: 'Monthly renewal switched on; starts next month' } });
        }
      }
      const monthly = input.monthly ?? before.monthlyAllocation;
      const reference = Math.max(input.available ?? 0, monthly);
      await tx.creditAccount.update({ where: { id }, data: { monthlyAllocation: monthly, ...(reference ? { lowBalanceThreshold: Math.floor(reference / 10) } : {}) } });
      return { available: before.balance - before.reserved, monthly: before.monthlyAllocation };
    });
  }

  /** Expires temporary allocations whose expiry has passed (unused remainder only). Idempotent. */
  async expireTemporaryAllocations(now = new Date()) {
    const due = await this.prisma.creditTransaction.findMany({ where: { type: 'ALLOCATION', expiresAt: { lte: now }, account: { ownerType: 'USER' } }, take: 500 });
    let expired = 0;
    for (const alloc of due) {
      await this.prisma.$transaction(async (tx) => {
        if (await tx.creditTransaction.count({ where: { type: 'EXPIRATION', referenceType: 'CreditTransaction', referenceId: alloc.id } })) return;
        const [a] = await this.lock(tx, [alloc.accountId]);
        const amount = Math.min(alloc.amount, Math.max(0, a.balance - a.reserved));
        await tx.creditAccount.update({ where: { id: a.id }, data: { balance: a.balance - amount } });
        await tx.creditTransaction.create({ data: { accountId: a.id, type: 'EXPIRATION', amount: -amount, balanceAfter: a.balance - amount, reservedAfter: a.reserved, referenceType: 'CreditTransaction', referenceId: alloc.id, description: 'Temporary allocation expired' } });
        expired++;
      });
    }
    return expired;
  }

  /** Monthly cycle: unused credits expire and the configured monthly allocation is granted. Idempotent per period. */
  async runMonthlyCycle(period = new Date().toISOString().slice(0, 7)) {
    const accounts = await this.prisma.creditAccount.findMany({ where: { ownerType: 'USER', monthlyAllocation: { gt: 0 } }, select: { id: true } });
    let processed = 0;
    for (const { id } of accounts) {
      await this.prisma.$transaction(async (tx) => {
        const [a] = await this.lock(tx, [id]);
        if (await tx.creditTransaction.count({ where: { accountId: id, type: 'ALLOCATION', referenceType: 'MonthlyCycle', referenceId: period } })) return;
        const account = await tx.creditAccount.findUniqueOrThrow({ where: { id } });
        const leftover = Math.max(0, a.balance - a.reserved);
        let balance = a.balance;
        if (leftover > 0) {
          balance -= leftover;
          await tx.creditTransaction.create({ data: { accountId: id, type: 'EXPIRATION', amount: -leftover, balanceAfter: balance, reservedAfter: a.reserved, referenceType: 'MonthlyCycle', referenceId: period, description: `Unused credits expired at start of ${period}` } });
        }
        balance += account.monthlyAllocation;
        await tx.creditTransaction.create({ data: { accountId: id, type: 'ALLOCATION', amount: account.monthlyAllocation, balanceAfter: balance, reservedAfter: a.reserved, referenceType: 'MonthlyCycle', referenceId: period, description: `Monthly allocation for ${period}` } });
        await tx.creditAccount.update({ where: { id }, data: { balance } });
        processed++;
      });
    }
    return processed;
  }

  private async checkLowBalance(accounts: LockedAccount[]) {
    for (const a of accounts) {
      const available = a.balance - a.reserved;
      if (a.ownerType !== 'USER' || a.lowBalanceThreshold == null || available > a.lowBalanceThreshold) continue;
      const owner = await this.prisma.user.findUnique({ where: { id: a.ownerId }, select: { fullName: true, organizationId: true } });
      if (!owner) continue;
      const empty = available <= 0;
      const common = { type: empty ? 'credits.limit_reached' : 'credits.low', severity: 'warning' as const, title: empty ? 'Credits used up' : 'Credits are running low', dedupeKey: `credits-low:${a.id}:${new Date().toISOString().slice(0, 10)}`, email: true };
      await this.notifications.notify([a.ownerId], { ...common, body: `You have ${available} credits left.`, link: '/dashboard' });
      await this.notifications.notifyPermission(owner.organizationId, 'credits.manage', { ...common, body: `${owner.fullName} has ${available} credits left.`, link: `/employees?id=${a.ownerId}` }, { excludeUserId: a.ownerId });
    }
  }
}
