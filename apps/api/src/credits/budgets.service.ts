import { Injectable } from '@nestjs/common';
import { CreditOwnerType, UsageType } from '@prisma/client';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

interface LimitContext {
  organizationId: string;
  companyId: string;
  departmentId?: string | null;
  userId: string;
  projectId?: string | null;
  providerKey: string;
}

const SCOPE_COLUMN: Record<CreditOwnerType, string | null> = { ORGANIZATION: null, COMPANY: 'companyId', DEPARTMENT: 'departmentId', USER: 'userId', PROJECT: 'projectId' };

@Injectable()
export class BudgetsService {
  constructor(private readonly prisma: PrismaService, private readonly settings: SettingsService, private readonly notifications: NotificationsService) {}

  static period(d = new Date()) {
    return d.toISOString().slice(0, 7);
  }

  private scopes(ctx: LimitContext) {
    const s: { scopeType: CreditOwnerType; scopeId: string }[] = [
      { scopeType: 'ORGANIZATION', scopeId: ctx.organizationId },
      { scopeType: 'COMPANY', scopeId: ctx.companyId },
      { scopeType: 'USER', scopeId: ctx.userId },
    ];
    if (ctx.departmentId) s.push({ scopeType: 'DEPARTMENT', scopeId: ctx.departmentId });
    if (ctx.projectId) s.push({ scopeType: 'PROJECT', scopeId: ctx.projectId });
    return s;
  }

  private usageWhere(orgId: string, scopeType: CreditOwnerType, scopeId: string, providerKey: string, period: string) {
    const start = new Date(`${period}-01T00:00:00Z`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const col = SCOPE_COLUMN[scopeType];
    return { organizationId: orgId, ...(col ? { [col]: scopeId } : {}), ...(providerKey !== '*' ? { providerKey } : {}), occurredAt: { gte: start, lt: end }, success: true };
  }

  /**
   * Enforces provider-specific monthly caps (credits and download counts) configured on budget rows.
   * Called before a download / generation is accepted. Employee daily / monthly download limits are checked too.
   */
  async assertWithinLimits(ctx: LimitContext, add: { credits: number; downloads: number }) {
    const period = BudgetsService.period();
    const budgets = await this.prisma.budgetAllocation.findMany({ where: { period, providerKey: { in: ['*', ctx.providerKey] }, OR: this.scopes(ctx) } });
    for (const b of budgets) {
      if (b.creditLimit == null && b.downloadLimit == null) continue;
      const where = this.usageWhere(ctx.organizationId, b.scopeType, b.scopeId, b.providerKey, period);
      if (b.creditLimit != null && add.credits > 0) {
        const used = (await this.prisma.usageRecord.aggregate({ where, _sum: { credits: true } }))._sum.credits ?? 0;
        if (used + add.credits > b.creditLimit) throw new AppError(429, 'PROVIDER_CREDIT_LIMIT_REACHED', `Monthly credit cap for ${b.providerKey === '*' ? 'all providers' : b.providerKey} reached at ${b.scopeType.toLowerCase()} level (${b.creditLimit}).`);
      }
      if (b.downloadLimit != null && add.downloads > 0) {
        const used = await this.prisma.usageRecord.count({ where: { ...where, type: 'DOWNLOAD' } });
        if (used + add.downloads > b.downloadLimit) throw new AppError(429, 'DOWNLOAD_LIMIT_REACHED', `Monthly download cap reached at ${b.scopeType.toLowerCase()} level (${b.downloadLimit}).`);
      }
    }
    if (add.downloads > 0) {
      const user = await this.prisma.user.findUnique({ where: { id: ctx.userId }, select: { dailyDownloadLimit: true, monthlyDownloadLimit: true } });
      const now = new Date();
      const count = (since: Date) => this.prisma.downloadRequest.count({ where: { userId: ctx.userId, createdAt: { gte: since }, status: { notIn: ['REJECTED', 'CANCELLED', 'FAILED', 'EXPIRED'] } } });
      if (user?.dailyDownloadLimit != null && (await count(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())))) + add.downloads > user.dailyDownloadLimit) {
        throw new AppError(429, 'DAILY_DOWNLOAD_LIMIT_REACHED', `Your daily download limit (${user.dailyDownloadLimit}) has been reached.`);
      }
      if (user?.monthlyDownloadLimit != null && (await count(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)))) + add.downloads > user.monthlyDownloadLimit) {
        throw new AppError(429, 'MONTHLY_DOWNLOAD_LIMIT_REACHED', `Your monthly download limit (${user.monthlyDownloadLimit}) has been reached.`);
      }
    }
  }

  /** Budget rows with utilisation. Spend = estimated usage cost, converted to the budget currency. */
  async utilisation(organizationId: string, period: string, filter: { companyIds: string[]; scopeType?: CreditOwnerType }) {
    const budgets = await this.prisma.budgetAllocation.findMany({ where: { organizationId, period, scopeType: filter.scopeType }, orderBy: [{ scopeType: 'asc' }, { createdAt: 'asc' }] });
    const out = [];
    for (const b of budgets) {
      const companyId = await this.companyOfScope(b.scopeType, b.scopeId);
      if (b.scopeType !== 'ORGANIZATION' && (!companyId || !filter.companyIds.includes(companyId))) continue;
      const where = this.usageWhere(organizationId, b.scopeType, b.scopeId, b.providerKey, period);
      const groups = await this.prisma.usageRecord.groupBy({ by: ['costCurrency'], where: { ...where, costAmount: { not: null } }, _sum: { costAmount: true, credits: true } });
      let spent = 0;
      let credits = 0;
      for (const g of groups) {
        credits += g._sum.credits ?? 0;
        spent += await this.settings.convert(organizationId, Number(g._sum.costAmount ?? 0), g.costCurrency ?? b.currency, b.currency).catch(() => 0);
      }
      const amount = Number(b.amount);
      out.push({ ...b, amount, companyId, scopeName: await this.scopeName(b.scopeType, b.scopeId), spentEstimate: Math.round(spent * 100) / 100, creditsUsed: credits, utilisationPct: amount > 0 ? Math.round((spent / amount) * 1000) / 10 : 0, spendIsEstimate: true });
    }
    return out;
  }

  async companyOfScope(scopeType: CreditOwnerType, scopeId: string): Promise<string | null> {
    switch (scopeType) {
      case 'COMPANY': return scopeId;
      case 'DEPARTMENT': return (await this.prisma.department.findUnique({ where: { id: scopeId }, select: { companyId: true } }))?.companyId ?? null;
      case 'USER': return (await this.prisma.user.findUnique({ where: { id: scopeId }, select: { companyId: true } }))?.companyId ?? null;
      case 'PROJECT': return (await this.prisma.project.findUnique({ where: { id: scopeId }, select: { companyId: true } }))?.companyId ?? null;
      default: return null;
    }
  }

  async scopeName(scopeType: CreditOwnerType, scopeId: string): Promise<string> {
    switch (scopeType) {
      case 'ORGANIZATION': return (await this.prisma.organization.findUnique({ where: { id: scopeId }, select: { name: true } }))?.name ?? 'Organization';
      case 'COMPANY': return (await this.prisma.company.findUnique({ where: { id: scopeId }, select: { name: true } }))?.name ?? '—';
      case 'DEPARTMENT': return (await this.prisma.department.findUnique({ where: { id: scopeId }, select: { name: true } }))?.name ?? '—';
      case 'USER': return (await this.prisma.user.findUnique({ where: { id: scopeId }, select: { fullName: true } }))?.fullName ?? '—';
      case 'PROJECT': return (await this.prisma.project.findUnique({ where: { id: scopeId }, select: { name: true } }))?.name ?? '—';
    }
  }

  /** Scheduler: notifies budget owners once per period when utilisation crosses the alert threshold. */
  async checkThresholds() {
    const period = BudgetsService.period();
    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    for (const org of orgs) {
      const companyIds = (await this.prisma.company.findMany({ where: { organizationId: org.id }, select: { id: true } })).map((c) => c.id);
      for (const b of await this.utilisation(org.id, period, { companyIds })) {
        if (b.amount <= 0 || b.utilisationPct < b.alertThresholdPct) continue;
        await this.notifications.notifyPermission(org.id, 'budgets.manage', {
          type: 'budget.threshold', severity: b.utilisationPct >= 100 ? 'error' : 'warning', title: 'Budget threshold reached',
          body: `${b.scopeName} has used an estimated ${b.utilisationPct}% of its ${period} budget (${b.spentEstimate} of ${b.amount} ${b.currency}).`,
          link: '/credits', dedupeKey: `budget:${b.id}:${b.utilisationPct >= 100 ? 100 : b.alertThresholdPct}`, email: true, channel: true,
        }, { companyId: b.companyId ?? undefined });
      }
    }
  }
}

export const USAGE_FOR_GENERATION: Record<string, UsageType> = {
  TEXT_TO_IMAGE: 'AI_IMAGE', IMAGE_TO_IMAGE: 'AI_IMAGE', TEXT_TO_VIDEO: 'AI_VIDEO', IMAGE_TO_VIDEO: 'AI_VIDEO', UPSCALE: 'UPSCALE',
  REMOVE_BACKGROUND: 'REMOVE_BACKGROUND', EXPAND: 'IMAGE_EDIT', EDIT: 'IMAGE_EDIT', PROMPT_ENHANCE: 'PROMPT_ENHANCE',
};
