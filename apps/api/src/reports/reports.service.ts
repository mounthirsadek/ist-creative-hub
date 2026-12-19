import { Injectable } from '@nestjs/common';
import { Prisma, UsageType } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { BudgetsService } from '../credits/budgets.service';
import { SettingsService } from '../settings/settings.service';

export interface ReportFilters {
  from?: string;
  to?: string;
  companyId?: string;
  departmentId?: string;
  providerKey?: string;
  userId?: string;
  projectId?: string;
  compare?: boolean;
  /** `all` (default, mock data disclosed in notes), `real` (excludes MOCK-connection usage) or `mock`. */
  dataMode?: 'all' | 'real' | 'mock';
}
export interface Column { key: string; label: string; type?: 'text' | 'number' | 'money' | 'date' | 'percent' }
export interface ReportResult {
  key: string;
  title: string;
  generatedAt: string;
  period: { from: string; to: string };
  columns: Column[];
  rows: Record<string, unknown>[];
  summary: Record<string, number | string | null>;
  comparison?: { period: { from: string; to: string }; summary: Record<string, number | string | null>; deltaPct: Record<string, number | null> };
  chart?: { type: 'bar' | 'line' | 'pie'; x: string; series: string[] };
  notes: string[];
}

export const REPORTS = [
  { key: 'employee-usage', title: 'Employee usage', financial: false },
  { key: 'department-usage', title: 'Department usage', financial: false },
  { key: 'company-usage', title: 'Company usage', financial: false },
  { key: 'subscription-cost', title: 'Subscription cost', financial: true },
  { key: 'credit-consumption', title: 'Credit consumption', financial: false },
  { key: 'ai-generation', title: 'AI generation', financial: false },
  { key: 'downloads', title: 'Downloads', financial: false },
  { key: 'license-compliance', title: 'License compliance', financial: false },
  { key: 'provider-performance', title: 'Provider performance', financial: false },
  { key: 'monthly-budget', title: 'Monthly budget', financial: true },
  { key: 'annual-expenditure', title: 'Annual expenditure', financial: true },
  { key: 'unused-subscriptions', title: 'Unused subscriptions', financial: true },
  { key: 'audit-activity', title: 'Audit activity', financial: false },
] as const;
export type ReportKey = (typeof REPORTS)[number]['key'];

const BILLABLE: UsageType[] = ['DOWNLOAD', 'AI_IMAGE', 'AI_VIDEO', 'UPSCALE', 'REMOVE_BACKGROUND', 'IMAGE_EDIT', 'PROMPT_ENHANCE'];
const ESTIMATE_NOTE = 'Costs are internal estimates (credits × configured unit cost), not provider invoices.';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const round = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly settings: SettingsService, private readonly budgets: BudgetsService) {}

  private range(f: ReportFilters) {
    const to = f.to ? new Date(f.to) : new Date();
    const from = f.from ? new Date(f.from) : new Date(to.getTime() - 30 * 86_400_000);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid date range');
    if (to.getTime() - from.getTime() > 800 * 86_400_000) throw new AppError(400, 'VALIDATION_ERROR', 'Date range may not exceed 800 days');
    return { from, to };
  }

  /** Usage-record filter = caller's data scope ∩ requested filters. */
  private usageWhere(user: AuthUser, f: ReportFilters, range: { from: Date; to: Date }): Prisma.UsageRecordWhereInput {
    if (f.companyId) this.scope.assertCompany(user, f.companyId);
    return {
      AND: [this.scope.where(user, { department: 'departmentId', owner: 'userId' }) as Prisma.UsageRecordWhereInput],
      occurredAt: { gte: range.from, lte: range.to }, ...(f.companyId ? { companyId: f.companyId } : {}), departmentId: f.departmentId, providerKey: f.providerKey, userId: f.userId, projectId: f.projectId,
      ...(f.dataMode === 'real' ? { isMock: false } : f.dataMode === 'mock' ? { isMock: true } : {}),
    };
  }

  private async names() {
    const [users, departments, companies, providers, projects] = await Promise.all([
      this.prisma.user.findMany({ select: { id: true, fullName: true, employeeId: true } }),
      this.prisma.department.findMany({ select: { id: true, name: true } }),
      this.prisma.company.findMany({ select: { id: true, name: true } }),
      this.prisma.provider.findMany({ select: { key: true, name: true } }),
      this.prisma.project.findMany({ select: { id: true, name: true, code: true } }),
    ]);
    const m = <T extends { id?: string; key?: string }>(rows: T[]) => new Map(rows.map((r) => [(r.id ?? r.key)!, r]));
    return { users: m(users), departments: m(departments), companies: m(companies), providers: m(providers), projects: m(projects) };
  }

  async run(user: AuthUser, key: ReportKey, filters: ReportFilters): Promise<ReportResult> {
    const def = REPORTS.find((r) => r.key === key);
    if (!def) throw new AppError(404, 'UNKNOWN_REPORT', 'Unknown report');
    if (def.financial && !user.permissions.has('reports.financial')) throw new AppError(403, 'FORBIDDEN', 'This report requires the financial reports permission');
    if (key === 'audit-activity' && !user.permissions.has('audit.view')) throw new AppError(403, 'FORBIDDEN', 'This report requires access to audit logs');
    const range = this.range(filters);
    const body = await this.build(user, key, filters, range);
    const result: ReportResult = { key, title: def.title, generatedAt: new Date().toISOString(), period: { from: iso(range.from), to: iso(range.to) }, ...body, notes: body.notes ?? [] } as ReportResult;
    // Simulated usage must never be mistaken for real provider usage: disclose it on every report that could contain it.
    if (filters.dataMode !== 'real' && !['subscription-cost', 'license-compliance', 'audit-activity', 'unused-subscriptions'].includes(key)) {
      const mock = await this.prisma.usageRecord.count({ where: { ...this.usageWhere(user, { ...filters, dataMode: 'mock' }, range), type: { in: BILLABLE } } });
      if (mock > 0) result.notes.unshift(`DEMONSTRATION DATA: this report includes ${mock} simulated usage record(s) produced through MOCK provider connections. They are not real provider usage or cost. Add dataMode=real to exclude them.`);
    }
    if (filters.compare) {
      const span = range.to.getTime() - range.from.getTime();
      const prev = { from: new Date(range.from.getTime() - span - 86_400_000), to: new Date(range.from.getTime() - 86_400_000) };
      const before = await this.build(user, key, filters, prev);
      const deltaPct: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(body.summary)) {
        const p = before.summary[k];
        deltaPct[k] = typeof v === 'number' && typeof p === 'number' && p !== 0 ? round(((v - p) / p) * 100) : null;
      }
      result.comparison = { period: { from: iso(prev.from), to: iso(prev.to) }, summary: before.summary, deltaPct };
    }
    return result;
  }

  private async usageBy(user: AuthUser, f: ReportFilters, range: { from: Date; to: Date }, dim: 'userId' | 'departmentId' | 'companyId') {
    const groups = await this.prisma.usageRecord.groupBy({ by: [dim, 'type'], where: { ...this.usageWhere(user, f, range), success: true, type: { in: BILLABLE } }, _sum: { credits: true, costAmount: true }, _count: { _all: true } });
    const rows = new Map<string, { id: string; downloads: number; aiImages: number; aiVideos: number; enhancements: number; credits: number; cost: number }>();
    for (const g of groups) {
      const id = (g[dim] as string | null) ?? 'none';
      const row = rows.get(id) ?? { id, downloads: 0, aiImages: 0, aiVideos: 0, enhancements: 0, credits: 0, cost: 0 };
      const n = g._count._all;
      if (g.type === 'DOWNLOAD') row.downloads += n;
      else if (g.type === 'AI_IMAGE') row.aiImages += n;
      else if (g.type === 'AI_VIDEO') row.aiVideos += n;
      else row.enhancements += n;
      row.credits += g._sum.credits ?? 0;
      row.cost += Number(g._sum.costAmount ?? 0);
      rows.set(id, row);
    }
    return [...rows.values()].sort((a, b) => b.credits - a.credits);
  }

  private usageSummary(rows: { downloads: number; aiImages: number; aiVideos: number; enhancements: number; credits: number; cost: number }[]) {
    return { downloads: rows.reduce((a, r) => a + r.downloads, 0), aiGenerations: rows.reduce((a, r) => a + r.aiImages + r.aiVideos, 0), enhancements: rows.reduce((a, r) => a + r.enhancements, 0), credits: rows.reduce((a, r) => a + r.credits, 0), estimatedCost: round(rows.reduce((a, r) => a + r.cost, 0)) };
  }

  private async build(user: AuthUser, key: ReportKey, f: ReportFilters, range: { from: Date; to: Date }): Promise<Pick<ReportResult, 'columns' | 'rows' | 'summary' | 'chart' | 'notes'>> {
    const n = await this.names();
    const unit = await this.settings.get(user.organizationId, 'credits.unitCost');
    const usageCols: Column[] = [{ key: 'downloads', label: 'Downloads', type: 'number' }, { key: 'aiImages', label: 'AI images', type: 'number' }, { key: 'aiVideos', label: 'AI videos', type: 'number' }, { key: 'enhancements', label: 'Enhancements', type: 'number' }, { key: 'credits', label: 'Credits', type: 'number' }, { key: 'cost', label: `Est. cost (${unit.currency})`, type: 'money' }];

    switch (key) {
      case 'employee-usage': {
        const rows = await this.usageBy(user, f, range, 'userId');
        return { columns: [{ key: 'employeeId', label: 'Employee ID' }, { key: 'name', label: 'Employee' }, ...usageCols], rows: rows.map((r) => ({ ...r, cost: round(r.cost), name: n.users.get(r.id)?.fullName ?? '—', employeeId: n.users.get(r.id)?.employeeId ?? '' })), summary: this.usageSummary(rows), chart: { type: 'bar', x: 'name', series: ['credits'] }, notes: [ESTIMATE_NOTE] };
      }
      case 'department-usage': {
        const rows = await this.usageBy(user, f, range, 'departmentId');
        return { columns: [{ key: 'name', label: 'Department' }, ...usageCols], rows: rows.map((r) => ({ ...r, cost: round(r.cost), name: n.departments.get(r.id)?.name ?? 'No department' })), summary: this.usageSummary(rows), chart: { type: 'bar', x: 'name', series: ['credits'] }, notes: [ESTIMATE_NOTE] };
      }
      case 'company-usage': {
        const rows = await this.usageBy(user, f, range, 'companyId');
        const total = rows.reduce((a, r) => a + r.credits, 0) || 1;
        return { columns: [{ key: 'name', label: 'Company' }, ...usageCols, { key: 'share', label: 'Share of credits', type: 'percent' }], rows: rows.map((r) => ({ ...r, cost: round(r.cost), name: n.companies.get(r.id)?.name ?? '—', share: round((r.credits / total) * 100) })), summary: this.usageSummary(rows), chart: { type: 'pie', x: 'name', series: ['credits'] }, notes: [ESTIMATE_NOTE, 'Share of credits is the basis for cost allocation across companies.'] };
      }
      case 'credit-consumption': {
        const groups = await this.prisma.usageRecord.findMany({ where: { ...this.usageWhere(user, f, range), success: true, type: { in: BILLABLE } }, select: { occurredAt: true, credits: true, providerKey: true }, take: 200_000 });
        const byDay = new Map<string, Record<string, number>>();
        const providers = new Set<string>();
        for (const g of groups) {
          const day = iso(g.occurredAt);
          const p = n.providers.get(g.providerKey ?? '')?.name ?? 'Other';
          providers.add(p);
          const row = byDay.get(day) ?? {};
          row[p] = (row[p] ?? 0) + g.credits;
          row.total = (row.total ?? 0) + g.credits;
          byDay.set(day, row);
        }
        const rows = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...Object.fromEntries([...providers].map((p) => [p, v[p] ?? 0])), total: v.total }));
        const credits = groups.reduce((a, g) => a + g.credits, 0);
        return { columns: [{ key: 'date', label: 'Date', type: 'date' }, ...[...providers].map((p) => ({ key: p, label: p, type: 'number' as const })), { key: 'total', label: 'Total', type: 'number' }], rows, summary: { credits, days: rows.length, averagePerDay: rows.length ? round(credits / rows.length) : 0, estimatedCost: round(credits * unit.amount) }, chart: { type: 'line', x: 'date', series: [...providers] }, notes: [ESTIMATE_NOTE] };
      }
      case 'ai-generation': {
        const where: Prisma.GenerationJobWhereInput = { ...(this.scope.where(user, { department: 'departmentId', owner: 'userId' }) as object), createdAt: { gte: range.from, lte: range.to }, ...(f.companyId ? { companyId: f.companyId } : {}), departmentId: f.departmentId, providerKey: f.providerKey, userId: f.userId, projectId: f.projectId };
        const groups = await this.prisma.generationJob.groupBy({ by: ['model', 'type', 'status', 'isMock'], where, _count: { _all: true }, _sum: { actualCredits: true, numOutputs: true } });
        const map = new Map<string, any>();
        for (const g of groups) {
          const k = `${g.model}|${g.type}|${g.isMock}`;
          const row = map.get(k) ?? { model: g.model, type: g.type, mock: g.isMock ? 'MOCK' : '', jobs: 0, completed: 0, failed: 0, outputs: 0, credits: 0 };
          row.jobs += g._count._all;
          if (g.status === 'COMPLETED') { row.completed += g._count._all; row.outputs += g._sum.numOutputs ?? 0; }
          if (g.status === 'FAILED') row.failed += g._count._all;
          row.credits += g._sum.actualCredits ?? 0;
          map.set(k, row);
        }
        const rows = [...map.values()].map((r) => ({ ...r, successRate: r.completed + r.failed ? round((r.completed / (r.completed + r.failed)) * 100) : null })).sort((a, b) => b.jobs - a.jobs);
        return { columns: [{ key: 'model', label: 'Model' }, { key: 'type', label: 'Type' }, { key: 'mock', label: 'Data' }, { key: 'jobs', label: 'Jobs', type: 'number' }, { key: 'completed', label: 'Completed', type: 'number' }, { key: 'failed', label: 'Failed', type: 'number' }, { key: 'successRate', label: 'Success rate', type: 'percent' }, { key: 'outputs', label: 'Outputs', type: 'number' }, { key: 'credits', label: 'Credits', type: 'number' }], rows, summary: { jobs: rows.reduce((a, r) => a + r.jobs, 0), completed: rows.reduce((a, r) => a + r.completed, 0), failed: rows.reduce((a, r) => a + r.failed, 0), credits: rows.reduce((a, r) => a + r.credits, 0) }, chart: { type: 'bar', x: 'model', series: ['completed', 'failed'] }, notes: ['Rows marked MOCK come from simulated provider connections.'] };
      }
      case 'downloads': {
        const where: Prisma.DownloadRequestWhereInput = { ...(this.scope.where(user, { department: 'departmentId', owner: 'userId' }) as object), createdAt: { gte: range.from, lte: range.to }, ...(f.companyId ? { companyId: f.companyId } : {}), departmentId: f.departmentId, providerKey: f.providerKey, userId: f.userId, projectId: f.projectId };
        const list = await this.prisma.downloadRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 5000 });
        const rows = list.map((d) => ({ id: d.id, date: d.createdAt.toISOString(), employee: n.users.get(d.userId)?.fullName ?? '—', company: n.companies.get(d.companyId)?.name ?? '—', department: n.departments.get(d.departmentId ?? '')?.name ?? '', project: n.projects.get(d.projectId ?? '')?.name ?? '', provider: n.providers.get(d.providerKey)?.name ?? d.providerKey, resourceId: d.resourceId, title: d.resourceTitle, url: d.resourceUrl, fileType: d.fileFormat ?? d.resourceType ?? '', status: d.status, approval: d.approvalStatus, credits: d.actualCredits ?? 0, licenseRef: d.licenseId ?? '' }));
        return { columns: [{ key: 'id', label: 'Download ID' }, { key: 'date', label: 'Requested', type: 'date' }, { key: 'employee', label: 'Employee' }, { key: 'company', label: 'Company' }, { key: 'department', label: 'Department' }, { key: 'project', label: 'Project' }, { key: 'provider', label: 'Provider' }, { key: 'resourceId', label: 'Resource ID' }, { key: 'title', label: 'Title' }, { key: 'url', label: 'Source URL' }, { key: 'fileType', label: 'File type' }, { key: 'status', label: 'Status' }, { key: 'approval', label: 'Approval' }, { key: 'credits', label: 'Credits', type: 'number' }, { key: 'licenseRef', label: 'Licence ref.' }], rows, summary: { requests: rows.length, completed: rows.filter((r) => r.status === 'COMPLETED').length, pending: rows.filter((r) => ['PENDING_APPROVAL', 'AWAITING_EMPLOYEE', 'APPROVED'].includes(r.status)).length, credits: rows.reduce((a, r) => a + r.credits, 0) }, notes: list.length === 5000 ? ['Limited to the 5,000 most recent requests; narrow the date range for a complete export.'] : [] };
      }
      case 'license-compliance': {
        const companyIds = f.companyId ? [f.companyId] : user.companyIds;
        if (f.companyId) this.scope.assertCompany(user, f.companyId);
        if (user.scope === 'SELF' || user.scope === 'DEPARTMENT') throw new AppError(403, 'FORBIDDEN', 'Company-level scope required');
        const [licenses, missing] = await Promise.all([
          this.prisma.assetLicense.findMany({ where: { companyId: { in: companyIds }, providerKey: f.providerKey, projectId: f.projectId, licenseDate: { gte: range.from, lte: range.to } }, orderBy: { licenseDate: 'desc' }, take: 5000 }),
          this.prisma.downloadRequest.findMany({ where: { companyId: { in: companyIds }, status: 'COMPLETED', licenseId: null, providerKey: f.providerKey, completedAt: { gte: range.from, lte: range.to } }, take: 2000 }),
        ]);
        const soon = Date.now() + 30 * 86_400_000;
        const rows = [
          ...licenses.map((l) => {
            const issues = [!l.projectId && 'NO_PROJECT', l.expiresAt && l.expiresAt.getTime() < Date.now() && 'EXPIRED', l.expiresAt && l.expiresAt.getTime() >= Date.now() && l.expiresAt.getTime() < soon && 'EXPIRING_SOON', l.providerKey === 'envato_elements' && !l.certificateAssetId && 'NO_CERTIFICATE'].filter(Boolean);
            return { status: issues.length ? issues.join(', ') : 'OK', provider: n.providers.get(l.providerKey)?.name ?? l.providerKey, company: n.companies.get(l.companyId)?.name ?? '', project: n.projects.get(l.projectId ?? '')?.name ?? '', resourceId: l.resourceId, title: l.resourceTitle ?? '', licenseType: l.licenseType, holder: l.licenseHolder, licenseDate: iso(l.licenseDate), expiresAt: l.expiresAt ? iso(l.expiresAt) : '', url: l.sourceUrl, registeredBy: n.users.get(l.registeredById)?.fullName ?? '' };
          }),
          ...missing.map((d) => ({ status: 'MISSING_LICENSE_RECORD', provider: n.providers.get(d.providerKey)?.name ?? d.providerKey, company: n.companies.get(d.companyId)?.name ?? '', project: n.projects.get(d.projectId ?? '')?.name ?? '', resourceId: d.resourceId, title: d.resourceTitle, licenseType: '', holder: '', licenseDate: '', expiresAt: '', url: d.resourceUrl, registeredBy: n.users.get(d.userId)?.fullName ?? '' })),
        ];
        const ok = rows.filter((r) => r.status === 'OK').length;
        return { columns: [{ key: 'status', label: 'Compliance status' }, { key: 'provider', label: 'Provider' }, { key: 'company', label: 'Company' }, { key: 'project', label: 'Project' }, { key: 'resourceId', label: 'Resource ID' }, { key: 'title', label: 'Title' }, { key: 'licenseType', label: 'Licence type' }, { key: 'holder', label: 'Licence holder' }, { key: 'licenseDate', label: 'Licence date', type: 'date' }, { key: 'expiresAt', label: 'Expires', type: 'date' }, { key: 'url', label: 'Source URL' }, { key: 'registeredBy', label: 'Registered by' }], rows, summary: { records: rows.length, compliant: ok, withIssues: rows.length - ok, complianceRate: rows.length ? round((ok / rows.length) * 100) : 100 }, notes: ['Downloads from MOCK connections never create licence records and are excluded.'] };
      }
      case 'provider-performance': {
        const where = this.usageWhere(user, f, range);
        const groups = await this.prisma.usageRecord.groupBy({ by: ['providerKey', 'type', 'success'], where: { ...where, providerKey: { not: null } }, _count: { _all: true }, _sum: { credits: true } });
        const jobs = await this.prisma.generationJob.findMany({ where: { ...(this.scope.where(user, { department: 'departmentId', owner: 'userId' }) as object), status: 'COMPLETED', createdAt: { gte: range.from, lte: range.to } }, select: { providerKey: true, submittedAt: true, completedAt: true }, take: 20_000 });
        const map = new Map<string, any>();
        for (const g of groups) {
          const row = map.get(g.providerKey!) ?? { provider: n.providers.get(g.providerKey!)?.name ?? g.providerKey, operations: 0, failedOperations: 0, failedApiCalls: 0, credits: 0 };
          if (g.type === 'PROVIDER_API_CALL') row.failedApiCalls += g.success ? 0 : g._count._all;
          else if (BILLABLE.includes(g.type)) { row.operations += g._count._all; if (!g.success) row.failedOperations += g._count._all; row.credits += g._sum.credits ?? 0; }
          map.set(g.providerKey!, row);
        }
        const rows = [...map.entries()].map(([pk, r]) => {
          const times = jobs.filter((j) => j.providerKey === pk && j.submittedAt && j.completedAt).map((j) => (j.completedAt!.getTime() - j.submittedAt!.getTime()) / 1000);
          return { ...r, successRate: r.operations ? round(((r.operations - r.failedOperations) / r.operations) * 100) : null, avgGenerationSeconds: times.length ? round(times.reduce((a, b) => a + b, 0) / times.length) : null };
        });
        return { columns: [{ key: 'provider', label: 'Provider' }, { key: 'operations', label: 'Operations', type: 'number' }, { key: 'failedOperations', label: 'Failed operations', type: 'number' }, { key: 'successRate', label: 'Success rate', type: 'percent' }, { key: 'failedApiCalls', label: 'Failed API calls', type: 'number' }, { key: 'avgGenerationSeconds', label: 'Avg. generation time (s)', type: 'number' }, { key: 'credits', label: 'Credits', type: 'number' }], rows, summary: { operations: rows.reduce((a, r) => a + r.operations, 0), failedApiCalls: rows.reduce((a, r) => a + r.failedApiCalls, 0), credits: rows.reduce((a, r) => a + r.credits, 0) }, chart: { type: 'bar', x: 'provider', series: ['operations', 'failedApiCalls'] }, notes: [] };
      }
      case 'subscription-cost':
      case 'unused-subscriptions': {
        const base = (await this.settings.get(user.organizationId, 'currencies')).base;
        const companyIds = f.companyId ? [f.companyId] : user.companyIds;
        if (f.companyId) this.scope.assertCompany(user, f.companyId);
        if (user.scope === 'SELF' || user.scope === 'DEPARTMENT') throw new AppError(403, 'FORBIDDEN', 'Company-level scope required');
        const subs = await this.prisma.subscription.findMany({ where: { deletedAt: null, companyId: { in: companyIds }, ...(f.providerKey ? { provider: { key: f.providerKey } } : {}) }, include: { provider: true, company: true, seats: { where: { releasedAt: null } } } });
        const since = new Date(Date.now() - 60 * 86_400_000);
        const rows = [];
        for (const s of subs) {
          const monthly = Number(s.renewalPrice ?? s.purchasePrice) / (s.billingPeriod === 'ANNUAL' ? 12 : 1);
          const monthlyBase = await this.settings.convert(user.organizationId, monthly, s.currency, base).catch(() => 0);
          const active = await this.prisma.usageRecord.groupBy({ by: ['userId'], where: { providerKey: s.provider.key, userId: { in: s.seats.map((x) => x.userId) }, occurredAt: { gte: since }, success: true, type: { in: BILLABLE } } });
          const idle = s.seats.length - active.length;
          const unassigned = Math.max(0, s.seatsTotal - s.seats.length);
          rows.push({ name: s.name, provider: s.provider.name, company: s.company.name, type: s.type, billing: s.billingPeriod, currency: s.currency, purchasePrice: Number(s.purchasePrice), renewalPrice: s.renewalPrice === null ? null : Number(s.renewalPrice), monthlyCostBase: round(monthlyBase), annualCostBase: round(monthlyBase * 12), seats: s.seatsTotal, assigned: s.seats.length, unassigned, idle60d: idle, utilisation: s.seatsTotal ? round((active.length / s.seatsTotal) * 100) : null, wasteBase: s.seatsTotal ? round((monthlyBase / s.seatsTotal) * (unassigned + idle)) : 0, expires: iso(s.expirationDate), autoRenew: s.autoRenew ? 'Yes' : 'No', payment: s.paymentStatus });
        }
        const filtered = key === 'unused-subscriptions' ? rows.filter((r) => r.unassigned + r.idle60d > 0).sort((a, b) => b.wasteBase - a.wasteBase) : rows;
        const cols: Column[] = key === 'unused-subscriptions'
          ? [{ key: 'name', label: 'Subscription' }, { key: 'provider', label: 'Provider' }, { key: 'company', label: 'Company' }, { key: 'seats', label: 'Seats', type: 'number' }, { key: 'assigned', label: 'Assigned', type: 'number' }, { key: 'unassigned', label: 'Unassigned', type: 'number' }, { key: 'idle60d', label: 'Idle 60 days', type: 'number' }, { key: 'utilisation', label: 'Active utilisation', type: 'percent' }, { key: 'wasteBase', label: `Est. monthly waste (${base})`, type: 'money' }, { key: 'expires', label: 'Expires', type: 'date' }]
          : [{ key: 'name', label: 'Subscription' }, { key: 'provider', label: 'Provider' }, { key: 'company', label: 'Company' }, { key: 'type', label: 'Type' }, { key: 'billing', label: 'Billing' }, { key: 'currency', label: 'Currency' }, { key: 'purchasePrice', label: 'Purchase price', type: 'money' }, { key: 'renewalPrice', label: 'Renewal price', type: 'money' }, { key: 'monthlyCostBase', label: `Monthly (${base})`, type: 'money' }, { key: 'annualCostBase', label: `Annual (${base})`, type: 'money' }, { key: 'seats', label: 'Seats', type: 'number' }, { key: 'assigned', label: 'Assigned', type: 'number' }, { key: 'expires', label: 'Expires', type: 'date' }, { key: 'autoRenew', label: 'Auto-renew' }, { key: 'payment', label: 'Payment' }];
        return { columns: cols, rows: filtered, summary: { subscriptions: filtered.length, monthlyCostBase: round(filtered.reduce((a, r) => a + r.monthlyCostBase, 0)), annualCostBase: round(filtered.reduce((a, r) => a + r.annualCostBase, 0)), estimatedMonthlyWasteBase: round(filtered.reduce((a, r) => a + r.wasteBase, 0)) }, chart: { type: 'bar', x: 'name', series: [key === 'unused-subscriptions' ? 'wasteBase' : 'monthlyCostBase'] }, notes: [`Amounts converted to ${base} with the manually maintained exchange rates in System Settings.`, 'A seat is "idle" when its holder recorded no downloads or AI usage for that provider in the last 60 days.'] };
      }
      case 'monthly-budget': {
        if (user.scope === 'SELF' || user.scope === 'DEPARTMENT') throw new AppError(403, 'FORBIDDEN', 'Company-level scope required');
        const period = (f.to ?? new Date().toISOString()).slice(0, 7);
        const rows = (await this.budgets.utilisation(user.organizationId, period, { companyIds: f.companyId ? [f.companyId] : user.companyIds })).filter((b) => b.scopeType !== 'ORGANIZATION' || user.scope === 'ORGANIZATION').map((b) => ({ scope: b.scopeType, name: b.scopeName, provider: b.providerKey === '*' ? 'All providers' : n.providers.get(b.providerKey)?.name ?? b.providerKey, period: b.period, currency: b.currency, budget: b.amount, spent: b.spentEstimate, remaining: round(b.amount - b.spentEstimate), utilisation: b.utilisationPct, creditsUsed: b.creditsUsed, creditLimit: b.creditLimit ?? '' }));
        return { columns: [{ key: 'scope', label: 'Level' }, { key: 'name', label: 'Name' }, { key: 'provider', label: 'Provider' }, { key: 'period', label: 'Period' }, { key: 'currency', label: 'Currency' }, { key: 'budget', label: 'Budget', type: 'money' }, { key: 'spent', label: 'Est. spend', type: 'money' }, { key: 'remaining', label: 'Remaining', type: 'money' }, { key: 'utilisation', label: 'Utilisation', type: 'percent' }, { key: 'creditsUsed', label: 'Credits used', type: 'number' }, { key: 'creditLimit', label: 'Credit cap', type: 'number' }], rows, summary: { budgets: rows.length, overBudget: rows.filter((r) => r.utilisation >= 100).length }, chart: { type: 'bar', x: 'name', series: ['budget', 'spent'] }, notes: [ESTIMATE_NOTE, `Period: ${period}.`] };
      }
      case 'annual-expenditure': {
        if (user.scope === 'SELF' || user.scope === 'DEPARTMENT') throw new AppError(403, 'FORBIDDEN', 'Company-level scope required');
        const base = (await this.settings.get(user.organizationId, 'currencies')).base;
        const year = Number((f.to ?? new Date().toISOString()).slice(0, 4));
        const companyIds = f.companyId ? [f.companyId] : user.companyIds;
        if (f.companyId) this.scope.assertCompany(user, f.companyId);
        const subs = await this.prisma.subscription.findMany({ where: { deletedAt: null, companyId: { in: companyIds }, startDate: { lte: new Date(Date.UTC(year, 11, 31, 23, 59, 59)) }, expirationDate: { gte: new Date(Date.UTC(year, 0, 1)) } } });
        const usage = await this.prisma.usageRecord.findMany({ where: { companyId: { in: companyIds }, success: true, costAmount: { not: null }, occurredAt: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } }, select: { occurredAt: true, costAmount: true, costCurrency: true, credits: true }, take: 500_000 });
        const rows = [];
        for (let m = 0; m < 12; m++) {
          const start = new Date(Date.UTC(year, m, 1)), end = new Date(Date.UTC(year, m + 1, 1));
          let subscriptions = 0;
          for (const s of subs) if (s.startDate < end && s.expirationDate >= start) subscriptions += await this.settings.convert(user.organizationId, Number(s.renewalPrice ?? s.purchasePrice) / (s.billingPeriod === 'ANNUAL' ? 12 : 1), s.currency, base).catch(() => 0);
          let usageCost = 0, credits = 0;
          for (const u of usage) if (u.occurredAt >= start && u.occurredAt < end) { usageCost += await this.settings.convert(user.organizationId, Number(u.costAmount), u.costCurrency ?? base, base).catch(() => 0); credits += u.credits; }
          rows.push({ month: `${year}-${String(m + 1).padStart(2, '0')}`, subscriptions: round(subscriptions), usage: round(usageCost), total: round(subscriptions + usageCost), credits });
        }
        return { columns: [{ key: 'month', label: 'Month' }, { key: 'subscriptions', label: `Subscriptions (${base})`, type: 'money' }, { key: 'usage', label: `Est. usage (${base})`, type: 'money' }, { key: 'total', label: `Total (${base})`, type: 'money' }, { key: 'credits', label: 'Credits', type: 'number' }], rows, summary: { year, subscriptions: round(rows.reduce((a, r) => a + r.subscriptions, 0)), usage: round(rows.reduce((a, r) => a + r.usage, 0)), total: round(rows.reduce((a, r) => a + r.total, 0)) }, chart: { type: 'bar', x: 'month', series: ['subscriptions', 'usage'] }, notes: ['Subscription cost is spread evenly over the months each subscription is active (accrual view), not when it was paid.', ESTIMATE_NOTE] };
      }
      case 'audit-activity': {
        const where: Prisma.AuditLogWhereInput = { organizationId: user.organizationId, createdAt: { gte: range.from, lte: range.to }, ...(user.scope === 'ORGANIZATION' ? (f.companyId ? { companyId: f.companyId } : {}) : { companyId: user.companyId }), actorId: f.userId };
        const groups = await this.prisma.auditLog.groupBy({ by: ['action', 'result'], where, _count: { _all: true } });
        const rows = groups.map((g) => ({ action: g.action, result: g.result, events: g._count._all })).sort((a, b) => b.events - a.events);
        return { columns: [{ key: 'action', label: 'Action' }, { key: 'result', label: 'Result' }, { key: 'events', label: 'Events', type: 'number' }], rows, summary: { events: rows.reduce((a, r) => a + r.events, 0), denied: rows.filter((r) => r.result === 'DENIED').reduce((a, r) => a + r.events, 0), failures: rows.filter((r) => r.result === 'FAILURE').reduce((a, r) => a + r.events, 0) }, chart: { type: 'bar', x: 'action', series: ['events'] }, notes: [] };
      }
    }
  }
}
