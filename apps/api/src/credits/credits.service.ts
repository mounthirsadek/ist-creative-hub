import { Injectable } from '@nestjs/common';
import { CreditAccount, CreditOwnerType, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AppError } from '../common/http';
import { creditEvents } from '../common/metrics';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

type Tx = Prisma.TransactionClient;

export interface ReserveInput {
  organizationId: string;
  companyId: string;
  departmentId?: string | null;
  userId: string;
  projectId?: string | null;
  amount: number;
  providerKey: string;
  referenceType: string;
  referenceId: string;
}

interface LockedAccount {
  id: string;
  ownerType: CreditOwnerType;
  ownerId: string;
  balance: number;
  reserved: number;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  lowBalanceThreshold: number | null;
}

const LEVEL_LABEL: Record<CreditOwnerType, string> = { ORGANIZATION: 'organization', COMPANY: 'company', DEPARTMENT: 'department', USER: 'employee', PROJECT: 'project' };

/**
 * Internal credit accounting.
 *
 * Model — "nested caps": every level of the hierarchy (organization → company → department → employee,
 * plus the project) may hold an account. A spend must fit inside EVERY existing account in the chain and is
 * recorded against each of them. Balances are internal allocations; they are never the provider's real balance.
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

  async ensureAccount(organizationId: string, ownerType: CreditOwnerType, ownerId: string, tx: Tx = this.prisma) {
    return tx.creditAccount.upsert({ where: { ownerType_ownerId: { ownerType, ownerId } }, create: { organizationId, ownerType, ownerId }, update: {} });
  }

  private async lock(tx: Tx, ids: string[]): Promise<LockedAccount[]> {
    if (!ids.length) return [];
    return tx.$queryRaw<LockedAccount[]>`
      SELECT id, "ownerType", "ownerId", balance, reserved, "dailyLimit", "monthlyLimit", "lowBalanceThreshold"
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

  private chainOwners(i: Pick<ReserveInput, 'organizationId' | 'companyId' | 'departmentId' | 'userId' | 'projectId'>) {
    const owners: { ownerType: CreditOwnerType; ownerId: string }[] = [
      { ownerType: 'USER', ownerId: i.userId },
      { ownerType: 'COMPANY', ownerId: i.companyId },
      { ownerType: 'ORGANIZATION', ownerId: i.organizationId },
    ];
    if (i.departmentId) owners.push({ ownerType: 'DEPARTMENT', ownerId: i.departmentId });
    if (i.projectId) owners.push({ ownerType: 'PROJECT', ownerId: i.projectId });
    return owners;
  }

  /** Read-only summary of the caller's allocation chain (used by dashboards and pre-flight checks). */
  async chainSummary(i: Pick<ReserveInput, 'organizationId' | 'companyId' | 'departmentId' | 'userId' | 'projectId'>) {
    const accounts = await this.prisma.creditAccount.findMany({ where: { OR: this.chainOwners(i) } });
    const levels = await Promise.all(
      accounts.map(async (a) => ({
        accountId: a.id, level: a.ownerType, balance: a.balance, reserved: a.reserved, available: a.balance - a.reserved,
        dailyLimit: a.dailyLimit, monthlyLimit: a.monthlyLimit, monthlyAllocation: a.monthlyAllocation,
        usedToday: await this.usedSince(a.id, CreditsService.startOfDay()),
        usedThisMonth: await this.usedSince(a.id, CreditsService.startOfMonth()),
      })),
    );
    const effective = levels.length
      ? Math.max(0, Math.min(...levels.map((l) => Math.min(l.available, l.dailyLimit != null ? l.dailyLimit - l.usedToday : Infinity, l.monthlyLimit != null ? l.monthlyLimit - l.usedThisMonth : Infinity))))
      : 0;
    return { levels, effectiveAvailable: effective, hasAllocation: levels.length > 0 };
  }

  // ── reserve / settle / release ──

  /** Reserves `amount` credits along the whole chain. Returns the reservation group id (null for zero-cost actions). */
  async reserve(input: ReserveInput): Promise<string | null> {
    if (!Number.isInteger(input.amount) || input.amount < 0) throw new AppError(400, 'INVALID_AMOUNT', 'Credit amount must be a non-negative integer');
    if (input.amount === 0) return null;
    const groupId = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      const ids = (await tx.creditAccount.findMany({ where: { OR: this.chainOwners(input) }, select: { id: true } })).map((a) => a.id);
      if (!ids.length) throw new AppError(402, 'NO_CREDIT_ALLOCATION', 'No credit allocation exists for you, your department or your company. Ask an administrator to allocate credits.');
      const accounts = await this.lock(tx, ids);
      for (const a of accounts) {
        const level = LEVEL_LABEL[a.ownerType];
        if (a.balance - a.reserved < input.amount) {
          throw new AppError(402, 'INSUFFICIENT_CREDITS', `Not enough credits at ${level} level (available ${a.balance - a.reserved}, required ${input.amount}).`, { level: a.ownerType, available: a.balance - a.reserved, required: input.amount });
        }
        if (a.dailyLimit != null && (await this.usedSince(a.id, CreditsService.startOfDay(), tx)) + input.amount > a.dailyLimit) {
          throw new AppError(429, 'DAILY_LIMIT_REACHED', `Daily credit limit reached at ${level} level (${a.dailyLimit}).`, { level: a.ownerType, limit: a.dailyLimit });
        }
        if (a.monthlyLimit != null && (await this.usedSince(a.id, CreditsService.startOfMonth(), tx)) + input.amount > a.monthlyLimit) {
          throw new AppError(429, 'MONTHLY_LIMIT_REACHED', `Monthly credit limit reached at ${level} level (${a.monthlyLimit}).`, { level: a.ownerType, limit: a.monthlyLimit });
        }
      }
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

  private async post(tx: Tx, accountId: string, type: 'ALLOCATION' | 'ADJUSTMENT' | 'EXPIRATION' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'RECONCILIATION', amount: number, extra: Partial<Prisma.CreditTransactionUncheckedCreateInput> = {}) {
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

  async adjust(accountId: string, delta: number, actorId: string, description: string) {
    if (!Number.isInteger(delta) || delta === 0) throw new AppError(400, 'INVALID_AMOUNT', 'Adjustment must be a non-zero integer');
    return this.prisma.$transaction((t) => this.post(t, accountId, 'ADJUSTMENT', delta, { actorId, description }));
  }

  async transfer(fromId: string, toId: string, amount: number, actorId: string, description: string) {
    if (fromId === toId) throw new AppError(400, 'INVALID_TRANSFER', 'Source and destination must differ');
    if (!Number.isInteger(amount) || amount <= 0) throw new AppError(400, 'INVALID_AMOUNT', 'Transfer amount must be a positive integer');
    const groupId = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [fromId, toId]); // consistent lock order
      await this.post(tx, fromId, 'TRANSFER_OUT', -amount, { actorId, description, groupId, referenceType: 'CreditAccount', referenceId: toId });
      await this.post(tx, toId, 'TRANSFER_IN', amount, { actorId, description, groupId, referenceType: 'CreditAccount', referenceId: fromId });
    });
    return { groupId };
  }

  /** Expires temporary allocations whose expiry has passed (unused remainder only). Idempotent. */
  async expireTemporaryAllocations(now = new Date()) {
    const due = await this.prisma.creditTransaction.findMany({ where: { type: 'ALLOCATION', expiresAt: { lte: now } }, take: 500 });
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
    const accounts = await this.prisma.creditAccount.findMany({ where: { monthlyAllocation: { gt: 0 } }, select: { id: true } });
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
      if (a.lowBalanceThreshold == null || available > a.lowBalanceThreshold) continue;
      const day = new Date().toISOString().slice(0, 10);
      const full = await this.prisma.creditAccount.findUnique({ where: { id: a.id } });
      if (!full) continue;
      const input = {
        type: available <= 0 ? 'credits.limit_reached' : 'credits.low',
        severity: 'warning' as const,
        title: available <= 0 ? 'Credit allocation exhausted' : 'Credit balance is low',
        body: `The ${LEVEL_LABEL[a.ownerType]} credit allocation has ${available} credits remaining.`,
        link: '/credits',
        dedupeKey: `credits-low:${a.id}:${day}`,
        email: true,
      };
      if (a.ownerType === 'USER') await this.notifications.notify([a.ownerId], input);
      const companyId = await this.companyOf(full);
      await this.notifications.notifyPermission(full.organizationId, 'credits.manage', input, { companyId: companyId ?? undefined });
    }
  }

  /** Resolves which company an account belongs to (null for organization-level accounts). */
  async companyOf(account: Pick<CreditAccount, 'ownerType' | 'ownerId'>): Promise<string | null> {
    switch (account.ownerType) {
      case 'COMPANY': return account.ownerId;
      case 'DEPARTMENT': return (await this.prisma.department.findUnique({ where: { id: account.ownerId }, select: { companyId: true } }))?.companyId ?? null;
      case 'USER': return (await this.prisma.user.findUnique({ where: { id: account.ownerId }, select: { companyId: true } }))?.companyId ?? null;
      case 'PROJECT': return (await this.prisma.project.findUnique({ where: { id: account.ownerId }, select: { companyId: true } }))?.companyId ?? null;
      default: return null;
    }
  }
}
