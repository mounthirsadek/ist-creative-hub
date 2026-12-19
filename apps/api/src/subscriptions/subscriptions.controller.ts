import { Body, Controller, Delete, Get, HttpCode, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BillingPeriod, PaymentStatus, Prisma, Subscription } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

class SubscriptionDto {
  @IsString() providerKey: string;
  @IsString() companyId: string;
  @IsString() @MinLength(2) @MaxLength(160) name: string;
  @IsString() @MaxLength(80) type: string;
  @IsString() @MaxLength(160) accountOwner: string;
  @IsEnum(BillingPeriod) billingPeriod: BillingPeriod;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) purchasePrice: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) renewalPrice?: number | null;
  @Matches(/^[A-Z]{3}$/) currency: string;
  @IsDateString() startDate: string;
  @IsDateString() expirationDate: string;
  @IsOptional() @IsDateString() renewalDate?: string | null;
  @IsOptional() @IsEnum(PaymentStatus) paymentStatus?: PaymentStatus;
  @IsOptional() @IsBoolean() autoRenew?: boolean;
  @IsInt() @Min(0) seatsTotal: number;
  @IsOptional() @IsBoolean() apiAvailable?: boolean;
  @IsOptional() @IsInt() @Min(0) creditsAvailable?: number | null;
  @IsOptional() @IsString() @MaxLength(1000) usageLimits?: string;
  @IsOptional() @IsString() connectionId?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) licensingRestrictions?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) coveredCompanyIds?: string[];
  /** Must be true before seats can be given to employees of other covered companies. */
  @IsOptional() @IsBoolean() multiEntityLicenseConfirmed?: boolean;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}
class SubscriptionQuery extends PageQuery {
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() providerKey?: string;
}
class SeatDto {
  @IsString() userId: string;
}
class PurchaseRequestDto {
  @IsString() providerKey: string;
  @IsString() @MinLength(2) @MaxLength(160) planName: string;
  @IsInt() @Min(1) seats: number;
  @IsOptional() @IsNumber() @Min(0) estimatedPrice?: number;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsString() @MinLength(10) @MaxLength(2000) justification: string;
}

const COST_FIELDS = ['purchasePrice', 'renewalPrice', 'paymentStatus', 'notes', 'accountOwner', 'autoRenew'] as const;
const daysUntil = (d: Date) => Math.ceil((d.getTime() - Date.now()) / 86_400_000);

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService, private readonly settings: SettingsService) {}

  /** Scheduler: reminders at the configured day offsets (default 30/15/7/3/1) — each sent once per subscription. */
  async sendExpiryReminders(now = new Date()) {
    const subs = await this.prisma.subscription.findMany({ where: { deletedAt: null, expirationDate: { gte: new Date(now.getTime() - 86_400_000) } }, include: { provider: true, company: true } });
    let sent = 0;
    for (const s of subs) {
      const { days } = await this.settings.get(s.company.organizationId, 'subscriptions.reminderDays');
      const left = Math.ceil((s.expirationDate.getTime() - now.getTime()) / 86_400_000);
      // The tightest threshold that has been reached (e.g. 6 days left → the 7-day reminder).
      const threshold = [...days].sort((a, b) => a - b).find((d) => left <= d);
      if (threshold === undefined || left < 0) continue;
      sent += await this.notifications.notifyPermission(s.company.organizationId, 'subscriptions.manage', {
        type: 'subscription.expiring', severity: threshold <= 3 ? 'error' : 'warning', title: `${s.name} expires in ${left} day${left === 1 ? '' : 's'}`,
        body: `${s.provider.name} subscription for ${s.company.name} expires on ${s.expirationDate.toISOString().slice(0, 10)}.${s.autoRenew ? ' Automatic renewal is ON.' : ' Automatic renewal is OFF.'}`,
        link: `/subscriptions?id=${s.id}`, dedupeKey: `sub-exp:${s.id}:${s.expirationDate.toISOString().slice(0, 10)}:${threshold}`, email: true, channel: true,
      }, { companyId: s.companyId });
    }
    return sent;
  }

  /** Whether the user holds an active seat on a non-expired subscription of the provider. */
  async activeSeat(userId: string, providerKey: string) {
    return this.prisma.subscriptionSeat.findFirst({
      where: { userId, releasedAt: null, subscription: { deletedAt: null, expirationDate: { gte: new Date() }, provider: { key: providerKey } } },
      include: { subscription: true },
    });
  }
}

@ApiTags('Subscriptions') @ApiBearerAuth()
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalsService,
    private readonly notifications: NotificationsService,
  ) {
    this.approvals.registerHandler('SUBSCRIPTION_PURCHASE', async (request, outcome) => {
      if (outcome !== 'APPROVED') return;
      // Purchases are never automated: procurement is notified and creates the subscription record once bought.
      await this.notifications.notifyPermission(request.organizationId, 'subscriptions.manage', { type: 'approval.decided', severity: 'info', title: 'Subscription purchase approved', body: `${request.title} — proceed with procurement and register the subscription.`, link: '/subscriptions', email: true }, { companyId: request.companyId });
    });
  }

  private present(user: AuthUser, s: Subscription & { seats?: { releasedAt: Date | null; userId: string }[] }) {
    const assigned = s.seats?.filter((x) => !x.releasedAt).length ?? 0;
    const out: Record<string, unknown> = { ...s, purchasePrice: Number(s.purchasePrice), renewalPrice: s.renewalPrice === null ? null : Number(s.renewalPrice), seatsAssigned: assigned, seatsAvailable: Math.max(0, s.seatsTotal - assigned), daysUntilExpiration: daysUntil(s.expirationDate), mySeat: !!s.seats?.some((x) => !x.releasedAt && x.userId === user.id) };
    delete out.seats;
    // Confidential billing fields are removed server-side for callers without the cost permission.
    if (!user.permissions.has('subscriptions.view_costs')) for (const f of COST_FIELDS) delete out[f];
    return out;
  }

  private visibility(user: AuthUser): Prisma.SubscriptionWhereInput {
    // Company-level roles see every subscription of their company; others see subscriptions they hold a seat on
    // or that belong to / cover their company (names only — costs are stripped).
    return { deletedAt: null, OR: [{ companyId: { in: user.companyIds } }, { coveredCompanyIds: { hasSome: user.companyIds }, multiEntityLicenseConfirmed: true }, { seats: { some: { userId: user.id, releasedAt: null } } }] };
  }

  @Get() @RequirePermissions('subscriptions.view')
  async list(@CurrentUser() user: AuthUser, @Query() q: SubscriptionQuery) {
    if (q.companyId) this.scope.assertCompany(user, q.companyId);
    const where: Prisma.SubscriptionWhereInput = { AND: [this.visibility(user), q.companyId ? { companyId: q.companyId } : {}, q.providerKey ? { provider: { key: q.providerKey } } : {}, q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}] };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.subscription.findMany({ where, skip, take, orderBy: { expirationDate: 'asc' }, include: { provider: { select: { key: true, name: true } }, company: { select: { id: true, name: true } }, seats: { select: { releasedAt: true, userId: true } } } }),
      this.prisma.subscription.count({ where }),
    ]);
    return paged(rows.map((s) => this.present(user, s)), total, q);
  }

  @Get('insights') @RequirePermissions('subscriptions.view', 'subscriptions.view_costs')
  @ApiOperation({ summary: 'Cost comparison, seat utilisation and unused-seat detection' })
  async insights(@CurrentUser() user: AuthUser) {
    const base = (await this.settings.get(user.organizationId, 'currencies')).base;
    const subs = await this.prisma.subscription.findMany({ where: { deletedAt: null, companyId: { in: user.companyIds } }, include: { provider: true, company: { select: { id: true, name: true } }, seats: { where: { releasedAt: null }, include: { user: { select: { id: true, fullName: true, email: true, status: true } } } } } });
    const since = new Date(Date.now() - 60 * 86_400_000);
    const rows = [];
    for (const s of subs) {
      const monthly = Number(s.renewalPrice ?? s.purchasePrice) / (s.billingPeriod === 'ANNUAL' ? 12 : 1);
      const monthlyBase = await this.settings.convert(user.organizationId, monthly, s.currency, base).catch(() => null);
      const active = await this.prisma.usageRecord.groupBy({ by: ['userId'], where: { providerKey: s.provider.key, userId: { in: s.seats.map((x) => x.userId) }, occurredAt: { gte: since }, success: true, type: { not: 'PROVIDER_API_CALL' } } });
      const activeIds = new Set(active.map((a) => a.userId));
      const idleSeats = s.seats.filter((x) => !activeIds.has(x.userId)).map((x) => ({ seatId: x.id, userId: x.userId, fullName: x.user.fullName, status: x.user.status, assignedAt: x.assignedAt }));
      rows.push({
        id: s.id, name: s.name, provider: s.provider.name, providerKey: s.provider.key, company: s.company.name, billingPeriod: s.billingPeriod, currency: s.currency,
        monthlyCost: Math.round(monthly * 100) / 100, monthlyCostBase: monthlyBase, baseCurrency: base, seatsTotal: s.seatsTotal, seatsAssigned: s.seats.length, seatsUnassigned: Math.max(0, s.seatsTotal - s.seats.length),
        seatsIdle60d: idleSeats.length, idleSeats, costPerSeatBase: monthlyBase !== null && s.seatsTotal ? Math.round((monthlyBase / s.seatsTotal) * 100) / 100 : null,
        costPerActiveSeatBase: monthlyBase !== null && activeIds.size ? Math.round((monthlyBase / activeIds.size) * 100) / 100 : null,
        estimatedWasteBase: monthlyBase !== null && s.seatsTotal ? Math.round(((monthlyBase / s.seatsTotal) * (Math.max(0, s.seatsTotal - s.seats.length) + idleSeats.length)) * 100) / 100 : null,
        daysUntilExpiration: daysUntil(s.expirationDate), expirationDate: s.expirationDate, autoRenew: s.autoRenew, paymentStatus: s.paymentStatus,
      });
    }
    return { baseCurrency: base, totalMonthlyCostBase: Math.round(rows.reduce((a, r) => a + (r.monthlyCostBase ?? 0), 0) * 100) / 100, subscriptions: rows };
  }

  @Get(':id') @RequirePermissions('subscriptions.view')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const s = await this.prisma.subscription.findFirst({ where: { id, AND: [this.visibility(user)] }, include: { provider: { select: { key: true, name: true } }, company: { select: { id: true, name: true } }, seats: { include: { user: { select: { id: true, fullName: true, email: true, companyId: true, status: true } } }, orderBy: { assignedAt: 'desc' } } } });
    if (!s) throw new AppError(404, 'NOT_FOUND', 'Subscription not found');
    const canSeeSeats = user.permissions.has('subscriptions.manage') && this.scope.canAccessCompany(user, s.companyId);
    return { ...this.present(user, s), seats: canSeeSeats ? s.seats : s.seats.filter((x) => x.userId === user.id) };
  }

  private async toData(user: AuthUser, dto: SubscriptionDto) {
    this.scope.assertManageCompany(user, dto.companyId);
    const provider = await this.prisma.provider.findUnique({ where: { key: dto.providerKey } });
    if (!provider) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown provider');
    if (new Date(dto.expirationDate) <= new Date(dto.startDate)) throw new AppError(400, 'VALIDATION_ERROR', 'Expiration date must be after the start date');
    for (const c of dto.coveredCompanyIds ?? []) this.scope.assertCompany(user, c);
    if (dto.connectionId && !(await this.prisma.providerConnection.count({ where: { id: dto.connectionId, organizationId: user.organizationId, providerId: provider.id } }))) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown connection');
    const { providerKey: _p, ...rest } = dto;
    return { ...rest, providerId: provider.id, startDate: new Date(dto.startDate), expirationDate: new Date(dto.expirationDate), renewalDate: dto.renewalDate ? new Date(dto.renewalDate) : null };
  }

  @Post() @RequirePermissions('subscriptions.manage')
  async create(@CurrentUser() user: AuthUser, @Body() dto: SubscriptionDto, @ReqMeta() meta: RequestMeta) {
    const s = await this.prisma.subscription.create({ data: await this.toData(user, dto) });
    await this.audit.log({ action: 'subscription.created', actor: user, companyId: s.companyId, targetType: 'Subscription', targetId: s.id, changes: dto, meta });
    return this.get(user, s.id);
  }

  @Patch(':id') @RequirePermissions('subscriptions.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SubscriptionDto, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.subscription.findFirst({ where: { id, deletedAt: null } });
    if (!before) throw new AppError(404, 'NOT_FOUND', 'Subscription not found');
    this.scope.assertManageCompany(user, before.companyId);
    const data = await this.toData(user, dto);
    const assigned = await this.prisma.subscriptionSeat.count({ where: { subscriptionId: id, releasedAt: null } });
    if (dto.seatsTotal < assigned) throw new AppError(409, 'SEATS_IN_USE', `${assigned} seats are assigned; release seats before reducing the total`);
    await this.prisma.subscription.update({ where: { id }, data });
    await this.audit.log({ action: 'subscription.updated', actor: user, companyId: before.companyId, targetType: 'Subscription', targetId: id, changes: { before, after: dto }, meta });
    return this.get(user, id);
  }

  @Delete(':id') @HttpCode(204) @RequirePermissions('subscriptions.manage')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const s = await this.prisma.subscription.findFirst({ where: { id, deletedAt: null } });
    if (!s) throw new AppError(404, 'NOT_FOUND', 'Subscription not found');
    this.scope.assertManageCompany(user, s.companyId);
    await this.prisma.$transaction([
      this.prisma.subscriptionSeat.updateMany({ where: { subscriptionId: id, releasedAt: null }, data: { releasedAt: new Date() } }),
      this.prisma.subscription.update({ where: { id }, data: { deletedAt: new Date() } }),
    ]);
    await this.audit.log({ action: 'subscription.deleted', actor: user, companyId: s.companyId, targetType: 'Subscription', targetId: id, meta });
  }

  @Post(':id/seats') @RequirePermissions('subscriptions.manage')
  @ApiOperation({ summary: 'Assign a licensed seat to an employee (capacity and legal-entity coverage enforced)' })
  async assignSeat(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SeatDto, @ReqMeta() meta: RequestMeta) {
    const target = await this.scope.loadUser(user, dto.userId);
    const seat = await this.prisma.$transaction(async (tx) => {
      // Row lock so two concurrent assignments cannot exceed the licensed seat count.
      const [s] = await tx.$queryRaw<Subscription[]>`SELECT * FROM subscriptions WHERE id = ${id} AND "deletedAt" IS NULL FOR UPDATE`;
      if (!s) throw new AppError(404, 'NOT_FOUND', 'Subscription not found');
      this.scope.assertManageCompany(user, s.companyId);
      if (target.status !== 'ACTIVE') throw new AppError(409, 'USER_NOT_ACTIVE', 'Seats can only be assigned to active employees');
      if (target.companyId !== s.companyId) {
        if (!s.coveredCompanyIds.includes(target.companyId)) throw new AppError(409, 'COMPANY_NOT_COVERED', 'This subscription does not cover the employee\'s company');
        if (!s.multiEntityLicenseConfirmed) throw new AppError(409, 'MULTI_ENTITY_NOT_CONFIRMED', 'Confirm that the provider licence explicitly covers the other legal entities before sharing seats across companies');
      }
      if (await tx.subscriptionSeat.count({ where: { subscriptionId: id, userId: dto.userId, releasedAt: null } })) throw new AppError(409, 'ALREADY_ASSIGNED', 'This employee already holds a seat');
      if ((await tx.subscriptionSeat.count({ where: { subscriptionId: id, releasedAt: null } })) >= s.seatsTotal) throw new AppError(409, 'NO_SEATS_AVAILABLE', 'All licensed seats are assigned');
      return tx.subscriptionSeat.create({ data: { subscriptionId: id, userId: dto.userId, assignedById: user.id } });
    });
    await this.audit.log({ action: 'subscription.seat_assigned', actor: user, companyId: target.companyId, targetType: 'Subscription', targetId: id, changes: { userId: dto.userId }, meta });
    return seat;
  }

  @Delete(':id/seats/:seatId') @HttpCode(204) @RequirePermissions('subscriptions.manage')
  async releaseSeat(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('seatId') seatId: string, @ReqMeta() meta: RequestMeta) {
    const seat = await this.prisma.subscriptionSeat.findFirst({ where: { id: seatId, subscriptionId: id, releasedAt: null }, include: { subscription: true } });
    if (!seat) throw new AppError(404, 'NOT_FOUND', 'Seat not found');
    this.scope.assertManageCompany(user, seat.subscription.companyId);
    await this.prisma.subscriptionSeat.update({ where: { id: seatId }, data: { releasedAt: new Date() } });
    await this.audit.log({ action: 'subscription.seat_released', actor: user, companyId: seat.subscription.companyId, targetType: 'Subscription', targetId: id, changes: { userId: seat.userId }, meta });
  }

  @Post('purchase-requests')
  @ApiOperation({ summary: 'Request a new subscription purchase — always requires administrator approval; nothing is bought automatically' })
  async purchaseRequest(@CurrentUser() user: AuthUser, @Body() dto: PurchaseRequestDto) {
    const provider = await this.prisma.provider.findUnique({ where: { key: dto.providerKey } });
    if (!provider) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown provider');
    const ctx = { organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, providerKey: dto.providerKey };
    const { rule } = await this.approvals.evaluate('SUBSCRIPTION_PURCHASE', ctx);
    return this.approvals.create({ type: 'SUBSCRIPTION_PURCHASE', ctx, rule: rule?.autoApprove ? null : rule, subjectType: 'Provider', subjectId: provider.id, title: `Purchase request: ${provider.name} — ${dto.planName} (${dto.seats} seat${dto.seats === 1 ? '' : 's'})`, summary: dto.justification, payload: { ...dto } });
  }
}
