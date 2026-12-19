import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma, UsageType } from '@prisma/client';
import { IsDateString, IsOptional, IsString } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { loadEnv } from '../config/env';
import { BudgetsService } from '../credits/budgets.service';
import { CreditsService } from '../credits/credits.service';
import { ProvidersService } from '../providers/providers.service';
import { SettingsService } from '../settings/settings.service';
import { StorageService } from '../storage/storage.service';

class DashboardQuery {
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() providerKey?: string;
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

const BILLABLE: UsageType[] = ['DOWNLOAD', 'AI_IMAGE', 'AI_VIDEO', 'UPSCALE', 'REMOVE_BACKGROUND', 'IMAGE_EDIT', 'PROMPT_ENHANCE'];

@ApiTags('Dashboards') @ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly settings: SettingsService, private readonly budgets: BudgetsService, private readonly credits: CreditsService, private readonly providers: ProvidersService, private readonly storage: StorageService) {}

  @Get('admin') @RequirePermissions('dashboard.admin')
  @ApiOperation({ summary: 'Administrator dashboard — every figure is computed from database records' })
  async admin(@CurrentUser() user: AuthUser, @Query() q: DashboardQuery) {
    if (q.companyId) this.scope.assertCompany(user, q.companyId);
    const companyIds = q.companyId ? [q.companyId] : user.companyIds;
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86_400_000);
    const scoped = this.scope.where(user, { department: 'departmentId', owner: 'userId' }) as object;
    const usage: Prisma.UsageRecordWhereInput = { AND: [scoped], companyId: { in: companyIds }, occurredAt: { gte: from, lte: to }, departmentId: q.departmentId, providerKey: q.providerKey, userId: q.userId, projectId: q.projectId };
    const people: Prisma.UserWhereInput = { deletedAt: null, companyId: { in: companyIds }, departmentId: q.departmentId ?? (user.scope === 'DEPARTMENT' ? user.departmentId ?? '-' : undefined) };
    const canCosts = user.permissions.has('subscriptions.view_costs');
    const base = (await this.settings.get(user.organizationId, 'currencies')).base;

    const [employees, activeEmployees, connections, subs, downloads, pendingApprovals, generations, failedApi, byType, byDept, byUser, byProvider, daily, accounts, mockJobs] = await Promise.all([
      this.prisma.user.count({ where: people }),
      this.prisma.user.count({ where: { ...people, status: 'ACTIVE' } }),
      this.prisma.providerConnection.findMany({ where: { organizationId: user.organizationId, OR: [{ companyId: null }, { companyId: { in: companyIds } }] }, include: { provider: { select: { key: true, name: true } } } }),
      this.prisma.subscription.findMany({ where: { deletedAt: null, companyId: { in: companyIds }, ...(q.providerKey ? { provider: { key: q.providerKey } } : {}) }, include: { provider: { select: { name: true } }, company: { select: { name: true } }, seats: { where: { releasedAt: null }, select: { id: true } } }, orderBy: { expirationDate: 'asc' } }),
      this.prisma.usageRecord.count({ where: { ...usage, type: 'DOWNLOAD', success: true } }),
      this.prisma.approvalRequest.count({ where: { organizationId: user.organizationId, status: 'PENDING', ...(this.scope.where(user, { department: 'departmentId' }) as object), companyId: { in: companyIds } } }),
      this.prisma.usageRecord.count({ where: { ...usage, type: { in: ['AI_IMAGE', 'AI_VIDEO'] }, success: true } }),
      this.prisma.usageRecord.count({ where: { ...usage, type: 'PROVIDER_API_CALL', success: false } }),
      this.prisma.usageRecord.groupBy({ by: ['type'], where: { ...usage, success: true, type: { in: BILLABLE } }, _sum: { credits: true }, _count: { _all: true } }),
      this.prisma.usageRecord.groupBy({ by: ['departmentId'], where: { ...usage, success: true, type: { in: BILLABLE } }, _sum: { credits: true }, _count: { _all: true }, orderBy: { _sum: { credits: 'desc' } }, take: 6 }),
      this.prisma.usageRecord.groupBy({ by: ['userId'], where: { ...usage, success: true, type: { in: BILLABLE } }, _sum: { credits: true }, _count: { _all: true }, orderBy: { _sum: { credits: 'desc' } }, take: 6 }),
      this.prisma.usageRecord.groupBy({ by: ['providerKey'], where: { ...usage, success: true, type: { in: BILLABLE } }, _sum: { credits: true }, _count: { _all: true } }),
      this.prisma.usageRecord.findMany({ where: { ...usage, success: true, type: { in: BILLABLE } }, select: { occurredAt: true, credits: true }, take: 100_000 }),
      this.prisma.creditAccount.findMany({ where: { organizationId: user.organizationId, OR: [{ ownerType: 'COMPANY', ownerId: { in: companyIds } }, ...(user.scope === 'ORGANIZATION' && !q.companyId ? [{ ownerType: 'ORGANIZATION' as const, ownerId: user.organizationId }] : [])] } }),
      this.prisma.generationJob.count({ where: { companyId: { in: companyIds }, isMock: true, createdAt: { gte: from, lte: to } } }),
    ]);

    const [departments, users, providers] = await Promise.all([
      this.prisma.department.findMany({ where: { id: { in: byDept.map((d) => d.departmentId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: byUser.map((u) => u.userId) } }, select: { id: true, fullName: true, jobTitle: true } }),
      this.prisma.provider.findMany({ select: { key: true, name: true } }),
    ]);
    let monthlyCost = 0;
    if (canCosts) for (const s of subs) if (s.expirationDate >= new Date()) monthlyCost += await this.settings.convert(user.organizationId, Number(s.renewalPrice ?? s.purchasePrice) / (s.billingPeriod === 'ANNUAL' ? 12 : 1), s.currency, base).catch(() => 0);
    const trend = new Map<string, number>();
    for (const d of daily) { const k = d.occurredAt.toISOString().slice(0, 10); trend.set(k, (trend.get(k) ?? 0) + d.credits); }
    const companyAccounts = accounts.filter((a) => a.ownerType === 'COMPANY');
    const orgAccount = accounts.find((a) => a.ownerType === 'ORGANIZATION');
    const balanceSource = orgAccount && !q.companyId ? [orgAccount] : companyAccounts;
    const budgets = user.scope === 'ORGANIZATION' || user.scope === 'COMPANY' ? await this.budgets.utilisation(user.organizationId, BudgetsService.period(), { companyIds }) : [];
    const expiring = subs.filter((s) => { const d = Math.ceil((s.expirationDate.getTime() - Date.now()) / 86_400_000); return d >= 0 && d <= 30; });
    const badConnections = connections.filter((c) => c.enabled && !['CONNECTED', 'MANUAL_WORKFLOW'].includes(c.status));
    const alerts = [
      ...badConnections.map((c) => ({ severity: 'error', title: `${c.provider.name}: ${c.status.replace(/_/g, ' ').toLowerCase()}`, detail: c.lastError ?? 'Connection requires attention', link: '/integrations' })),
      ...expiring.map((s) => ({ severity: 'warning', title: `${s.name} expires ${s.expirationDate.toISOString().slice(0, 10)}`, detail: `${s.provider.name} · ${s.company.name} · auto-renew ${s.autoRenew ? 'on' : 'off'}`, link: `/subscriptions?id=${s.id}` })),
      ...budgets.filter((b) => b.utilisationPct >= b.alertThresholdPct && b.amount > 0).map((b) => ({ severity: b.utilisationPct >= 100 ? 'error' : 'warning', title: `${b.scopeName} budget at ${b.utilisationPct}%`, detail: `${b.spentEstimate} of ${b.amount} ${b.currency} (estimate)`, link: '/credits' })),
      ...(failedApi > 0 ? [{ severity: 'warning', title: `${failedApi} failed provider API request${failedApi === 1 ? '' : 's'}`, detail: 'In the selected period', link: '/system-health' }] : []),
    ];
    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      totals: {
        employees, activeEmployees, connectedProviders: connections.filter((c) => c.enabled && ['CONNECTED', 'MANUAL_WORKFLOW'].includes(c.status)).length, configuredProviders: connections.length,
        activeSubscriptions: subs.filter((s) => s.expirationDate >= new Date()).length, monthlySubscriptionCost: canCosts ? Math.round(monthlyCost * 100) / 100 : null, baseCurrency: base,
        creditBalance: balanceSource.reduce((a, x) => a + x.balance - x.reserved, 0), creditBalanceLevel: orgAccount && !q.companyId ? 'ORGANIZATION' : 'COMPANY',
        creditConsumption: byType.reduce((a, t) => a + (t._sum.credits ?? 0), 0), downloads, pendingRequests: pendingApprovals, aiGenerations: generations, failedApiRequests: failedApi,
      },
      renewals: subs.slice(0, 8).map((s) => ({ id: s.id, name: s.name, provider: s.provider.name, company: s.company.name, expirationDate: s.expirationDate, daysLeft: Math.ceil((s.expirationDate.getTime() - Date.now()) / 86_400_000), autoRenew: s.autoRenew, seatsTotal: s.seatsTotal, seatsAssigned: s.seats.length })),
      usageByType: byType.map((t) => ({ type: t.type, count: t._count._all, credits: t._sum.credits ?? 0 })),
      topDepartments: byDept.map((d) => ({ id: d.departmentId, name: departments.find((x) => x.id === d.departmentId)?.name ?? 'No department', credits: d._sum.credits ?? 0, actions: d._count._all })),
      topEmployees: byUser.map((u) => ({ id: u.userId, name: users.find((x) => x.id === u.userId)?.fullName ?? '—', jobTitle: users.find((x) => x.id === u.userId)?.jobTitle, credits: u._sum.credits ?? 0, actions: u._count._all })),
      providerDistribution: byProvider.map((p) => ({ providerKey: p.providerKey, name: providers.find((x) => x.key === p.providerKey)?.name ?? p.providerKey ?? 'Other', credits: p._sum.credits ?? 0, actions: p._count._all })),
      creditTrend: [...trend.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, credits]) => ({ date, credits })),
      budgetUtilisation: budgets.slice(0, 8).map((b) => ({ id: b.id, name: b.scopeName, scopeType: b.scopeType, amount: b.amount, spentEstimate: b.spentEstimate, currency: b.currency, utilisationPct: b.utilisationPct })),
      providers: connections.map((c) => ({ id: c.id, provider: c.provider.name, providerKey: c.provider.key, name: c.name, mode: c.mode, status: c.status, enabled: c.enabled, lastVerifiedAt: c.lastVerifiedAt, manualBalance: c.manualBalance, manualBalanceAt: c.manualBalanceAt })),
      alerts,
      // Any figure influenced by simulated (MOCK) connections is disclosed so demo data is never mistaken for real data.
      dataNotice: { containsMockData: mockJobs > 0 || connections.some((c) => c.mode === 'MOCK'), mockConnections: connections.filter((c) => c.mode === 'MOCK').map((c) => c.name), demoSeed: loadEnv().NODE_ENV !== 'production' && (await this.prisma.systemSetting.count({ where: { organizationId: user.organizationId, key: 'demo.seeded' } })) > 0 },
    };
  }

  @Get('me')
  @ApiOperation({ summary: 'Personal employee dashboard' })
  async me(@CurrentUser() user: AuthUser) {
    const [catalogue, projects, seats, credits, limits, requests, downloads, favorites, outputs, myApprovals, toDecide, unread, monthDownloads, dayDownloads] = await Promise.all([
      this.prisma.provider.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.project.findMany({ where: { deletedAt: null, status: { in: ['ACTIVE', 'PLANNING'] }, members: { some: { userId: user.id } } }, orderBy: { updatedAt: 'desc' }, take: 8, select: { id: true, name: true, code: true, status: true, endDate: true } }),
      this.prisma.subscriptionSeat.findMany({ where: { userId: user.id, releasedAt: null, subscription: { deletedAt: null } }, select: { subscription: { select: { id: true, name: true, expirationDate: true, provider: { select: { key: true, name: true } } } } } }),
      this.credits.chainSummary({ organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id }),
      this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { dailyDownloadLimit: true, monthlyDownloadLimit: true } }),
      this.prisma.downloadRequest.findMany({ where: { userId: user.id, status: { in: ['PENDING_APPROVAL', 'APPROVED', 'AWAITING_EMPLOYEE', 'PROCESSING'] } }, orderBy: { createdAt: 'desc' }, take: 6 }),
      this.prisma.downloadRequest.findMany({ where: { userId: user.id, status: 'COMPLETED' }, orderBy: { completedAt: 'desc' }, take: 6 }),
      this.prisma.favorite.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 8 }),
      this.prisma.generationJob.findMany({ where: { userId: user.id, status: 'COMPLETED' }, orderBy: { completedAt: 'desc' }, take: 6, include: { outputs: { take: 1, orderBy: { index: 'asc' } } } }),
      this.prisma.approvalRequest.findMany({ where: { requesterId: user.id, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 6 }),
      user.permissions.has('approvals.decide') && user.scope !== 'SELF' ? this.prisma.approvalRequest.count({ where: { organizationId: user.organizationId, status: 'PENDING', requesterId: { not: user.id }, ...(this.scope.where(user, { department: 'departmentId' }) as object) } }) : 0,
      this.prisma.notification.findMany({ where: { userId: user.id, readAt: null }, orderBy: { createdAt: 'desc' }, take: 6 }),
      this.prisma.downloadRequest.count({ where: { userId: user.id, createdAt: { gte: CreditsService.startOfMonth() }, status: { notIn: ['REJECTED', 'CANCELLED', 'FAILED', 'EXPIRED'] } } }),
      this.prisma.downloadRequest.count({ where: { userId: user.id, createdAt: { gte: CreditsService.startOfDay() }, status: { notIn: ['REJECTED', 'CANCELLED', 'FAILED', 'EXPIRED'] } } }),
    ]);
    const services = await Promise.all(catalogue.map(async (p) => {
      const access = await this.providers.accessFor(user, p.id);
      const { connection } = await this.providers.findConnection(user.organizationId, user.companyId, p.key);
      return { key: p.key, name: p.name, description: p.description, integrationType: p.integrationType, available: user.permissions.has(`providers.${p.key}.access`) && access.allowed && !!connection, isMock: connection?.mode === 'MOCK', status: connection?.status ?? 'CONFIGURATION_REQUIRED' };
    }));
    const serialize = <T extends { fileSizeBytes: bigint | null }>(r: T) => ({ ...r, fileSizeBytes: r.fileSizeBytes?.toString() ?? null });
    return {
      services, projects, subscriptions: seats.map((s) => s.subscription), credits,
      limits: { dailyDownloadLimit: limits.dailyDownloadLimit, monthlyDownloadLimit: limits.monthlyDownloadLimit, downloadsToday: dayDownloads, downloadsThisMonth: monthDownloads },
      activeRequests: requests.map(serialize), downloadHistory: downloads.map(serialize), favorites,
      recentOutputs: await Promise.all(outputs.map(async (j) => ({ id: j.id, model: j.model, type: j.type, prompt: j.prompt, isMock: j.isMock, completedAt: j.completedAt, previewUrl: j.outputs[0]?.storageKey ? await this.storage.signedUrl(j.outputs[0].storageKey, { inline: true, contentType: j.outputs[0].mimeType ?? undefined }) : null }))),
      pendingApprovals: myApprovals, approvalsToDecide: toDecide, notifications: unread,
    };
  }
}
