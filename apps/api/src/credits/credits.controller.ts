import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApprovalRequest, CreditOwnerType, Prisma } from '@prisma/client';
import { IsDateString, IsEnum, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApprovalOutcome, ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequireAnyPermission, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { BudgetsService } from './budgets.service';
import { CreditsService } from './credits.service';

class AccountConfigDto {
  @IsEnum(CreditOwnerType) ownerType: CreditOwnerType;
  @IsString() ownerId: string;
  @IsOptional() @IsInt() @Min(0) monthlyAllocation?: number;
  @IsOptional() @IsInt() @Min(0) dailyLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) monthlyLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) lowBalanceThreshold?: number | null;
}
class AllocateDto {
  @IsInt() @Min(1) @Max(100_000_000) amount: number;
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
  /** Makes this a temporary allocation: any unused part expires at this time. */
  @IsOptional() @IsDateString() expiresAt?: string;
}
class AdjustDto {
  @IsInt() @Min(-100_000_000) @Max(100_000_000) delta: number;
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
}
class TransferDto {
  @IsString() fromAccountId: string;
  @IsString() toAccountId: string;
  @IsInt() @Min(1) amount: number;
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
}
class CreditRequestDto {
  @IsInt() @Min(1) @Max(1_000_000) amount: number;
  @IsString() @MinLength(5) @MaxLength(500) justification: string;
  @IsOptional() @IsInt() @Min(1) @Max(365) validDays?: number;
}
class AccountQuery extends PageQuery {
  @IsOptional() @IsEnum(CreditOwnerType) ownerType?: CreditOwnerType;
}
class BudgetDto {
  @IsEnum(CreditOwnerType) scopeType: CreditOwnerType;
  @IsString() scopeId: string;
  @IsOptional() @IsString() @MaxLength(60) providerKey?: string;
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period: string;
  @IsString() @Matches(/^[A-Z]{3}$/) currency: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) amount: number;
  @IsOptional() @IsInt() @Min(0) creditLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) downloadLimit?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(100) alertThresholdPct?: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
class BudgetQuery {
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period?: string;
  @IsOptional() @IsEnum(CreditOwnerType) scopeType?: CreditOwnerType;
}

@ApiTags('Credits & budgets') @ApiBearerAuth()
@Controller()
export class CreditsController {
  constructor(
    private readonly credits: CreditsService,
    private readonly budgets: BudgetsService,
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
  ) {
    this.approvals.registerHandler('CREDIT_ALLOCATION', (request, outcome, actor) => this.onCreditRequestDecided(request, outcome, actor));
  }

  /** Verifies the caller may administer the owner of a credit account / budget and returns its company. */
  private async assertOwner(user: AuthUser, ownerType: CreditOwnerType, ownerId: string): Promise<string | null> {
    switch (ownerType) {
      case 'ORGANIZATION':
        if (user.scope !== 'ORGANIZATION' || ownerId !== user.organizationId) throw new AppError(403, 'FORBIDDEN', 'Organization-level scope required');
        return null;
      case 'COMPANY':
        this.scope.assertManageCompany(user, ownerId);
        return ownerId;
      case 'DEPARTMENT':
        return (await this.scope.assertDepartment(user, ownerId)).companyId;
      case 'USER': {
        if (user.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
        return (await this.scope.loadUser(user, ownerId)).companyId;
      }
      case 'PROJECT': {
        const p = await this.scope.assertProject(user, ownerId);
        if (user.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
        return p.companyId;
      }
    }
  }

  private async loadAccount(user: AuthUser, id: string) {
    const account = await this.prisma.creditAccount.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!account) throw new AppError(404, 'NOT_FOUND', 'Credit account not found');
    const companyId = await this.assertOwner(user, account.ownerType, account.ownerId);
    return { account, companyId };
  }

  @Get('credits/me')
  @ApiOperation({ summary: 'My allocation chain: balances, limits and usage (internal allocations, not provider balances)' })
  me(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string) {
    return this.credits.chainSummary({ organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, projectId });
  }

  @Get('credits/accounts') @RequireAnyPermission('credits.view', 'credits.manage')
  async accounts(@CurrentUser() user: AuthUser, @Query() q: AccountQuery) {
    // Resolve the owners visible to the caller, then load their accounts.
    const companyWhere = this.scope.where(user, { company: 'id' });
    const [companies, departments, users, projects] = await Promise.all([
      user.scope === 'ORGANIZATION' || user.scope === 'COMPANY' ? this.prisma.company.findMany({ where: { ...(companyWhere as object), deletedAt: null }, select: { id: true, name: true } }) : [],
      this.prisma.department.findMany({ where: { deletedAt: null, companyId: { in: user.companyIds }, ...(user.scope === 'DEPARTMENT' ? { id: user.departmentId ?? '-' } : {}), ...(user.scope === 'SELF' ? { id: '-' } : {}) }, select: { id: true, name: true, companyId: true } }),
      this.prisma.user.findMany({ where: { deletedAt: null, ...(this.scope.where(user, { department: 'departmentId', owner: 'id' }) as object) }, select: { id: true, fullName: true, companyId: true } }),
      this.prisma.project.findMany({ where: { deletedAt: null, ...(this.scope.where(user, { department: 'departmentId' }) as object), ...(user.scope === 'SELF' ? { members: { some: { userId: user.id } } } : {}) }, select: { id: true, name: true, companyId: true } }),
    ]);
    const names = new Map<string, { name: string; companyId: string | null }>();
    companies.forEach((c) => names.set(`COMPANY:${c.id}`, { name: c.name, companyId: c.id }));
    departments.forEach((d) => names.set(`DEPARTMENT:${d.id}`, { name: d.name, companyId: d.companyId }));
    users.forEach((u) => names.set(`USER:${u.id}`, { name: u.fullName, companyId: u.companyId }));
    projects.forEach((p) => names.set(`PROJECT:${p.id}`, { name: p.name, companyId: p.companyId }));
    if (user.scope === 'ORGANIZATION') names.set(`ORGANIZATION:${user.organizationId}`, { name: 'Organization', companyId: null });
    const or: Prisma.CreditAccountWhereInput[] = (['ORGANIZATION', 'COMPANY', 'DEPARTMENT', 'USER', 'PROJECT'] as CreditOwnerType[])
      .filter((t) => !q.ownerType || q.ownerType === t)
      .map((t) => ({ ownerType: t, ownerId: { in: [...names.keys()].filter((k) => k.startsWith(`${t}:`)).map((k) => k.slice(t.length + 1)) } }));
    const where: Prisma.CreditAccountWhereInput = { organizationId: user.organizationId, OR: or };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([this.prisma.creditAccount.findMany({ where, orderBy: [{ ownerType: 'asc' }, { createdAt: 'asc' }], skip, take }), this.prisma.creditAccount.count({ where })]);
    const companyNames = new Map((await this.prisma.company.findMany({ where: { id: { in: user.companyIds } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    const data = await Promise.all(rows.map(async (a) => {
      const owner = names.get(`${a.ownerType}:${a.ownerId}`);
      return { ...a, ownerName: owner?.name ?? '—', companyId: owner?.companyId ?? null, companyName: owner?.companyId ? companyNames.get(owner.companyId) ?? null : null, available: a.balance - a.reserved, usedThisMonth: await this.credits.usedSince(a.id, CreditsService.startOfMonth()) };
    }));
    return paged(data, total, q);
  }

  @Put('credits/accounts') @RequirePermissions('credits.manage')
  @ApiOperation({ summary: 'Create or configure the credit account of an organization / company / department / employee / project' })
  async configure(@CurrentUser() user: AuthUser, @Body() dto: AccountConfigDto, @ReqMeta() meta: RequestMeta) {
    const companyId = await this.assertOwner(user, dto.ownerType, dto.ownerId);
    const { ownerType, ownerId, ...config } = dto;
    const account = await this.prisma.creditAccount.upsert({ where: { ownerType_ownerId: { ownerType, ownerId } }, create: { organizationId: user.organizationId, ownerType, ownerId, ...config }, update: config });
    await this.audit.log({ action: 'credits.account_configured', actor: user, companyId, targetType: 'CreditAccount', targetId: account.id, changes: dto, meta });
    return account;
  }

  @Get('credits/accounts/:id/transactions') @RequireAnyPermission('credits.view', 'credits.manage')
  async transactions(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() q: PageQuery) {
    await this.loadAccount(user, id);
    const { skip, take } = paging(q);
    const [data, total] = await Promise.all([
      this.prisma.creditTransaction.findMany({ where: { accountId: id }, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.creditTransaction.count({ where: { accountId: id } }),
    ]);
    return paged(data, total, q);
  }

  @Post('credits/accounts/:id/allocate') @RequirePermissions('credits.manage')
  async allocate(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AllocateDto, @ReqMeta() meta: RequestMeta) {
    const { companyId } = await this.loadAccount(user, id);
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : undefined;
    if (expiresAt && expiresAt <= new Date()) throw new AppError(400, 'VALIDATION_ERROR', 'expiresAt must be in the future');
    const tx = await this.credits.allocate(id, dto.amount, user.id, dto.reason, { expiresAt });
    await this.audit.log({ action: expiresAt ? 'credits.temporary_allocation' : 'credits.allocated', actor: user, companyId, targetType: 'CreditAccount', targetId: id, changes: dto, meta });
    return tx;
  }

  @Post('credits/accounts/:id/adjust') @RequirePermissions('credits.manage')
  async adjust(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AdjustDto, @ReqMeta() meta: RequestMeta) {
    const { companyId } = await this.loadAccount(user, id);
    const tx = await this.credits.adjust(id, dto.delta, user.id, dto.reason);
    await this.audit.log({ action: 'credits.adjusted', actor: user, companyId, targetType: 'CreditAccount', targetId: id, changes: dto, meta });
    return tx;
  }

  @Post('credits/transfer') @RequirePermissions('credits.manage')
  async transfer(@CurrentUser() user: AuthUser, @Body() dto: TransferDto, @ReqMeta() meta: RequestMeta) {
    const from = await this.loadAccount(user, dto.fromAccountId);
    await this.loadAccount(user, dto.toAccountId);
    const result = await this.credits.transfer(dto.fromAccountId, dto.toAccountId, dto.amount, user.id, dto.reason);
    await this.audit.log({ action: 'credits.transferred', actor: user, companyId: from.companyId, targetType: 'CreditAccount', targetId: dto.fromAccountId, changes: dto, meta });
    return result;
  }

  @Post('credits/requests')
  @ApiOperation({ summary: 'Employee request for additional (temporary) credits — routed to Finance for approval' })
  async request(@CurrentUser() user: AuthUser, @Body() dto: CreditRequestDto) {
    const ctx = { organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, creditCost: dto.amount };
    const { required, rule } = await this.approvals.evaluate('CREDIT_ALLOCATION', ctx);
    if (!required) throw new AppError(409, 'RULE_MISCONFIGURED', 'Additional credit allocations cannot be auto-approved. Ask an administrator to review the approval rules.');
    return this.approvals.create({
      type: 'CREDIT_ALLOCATION', ctx, rule, subjectType: 'User', subjectId: user.id,
      title: `${user.fullName} requests ${dto.amount} additional credits`, summary: dto.justification, payload: { amount: dto.amount, validDays: dto.validDays ?? 30 },
    });
  }

  private async onCreditRequestDecided(request: ApprovalRequest, outcome: ApprovalOutcome, actor: AuthUser | null) {
    if (outcome !== 'APPROVED') return;
    const payload = request.payload as { amount: number; validDays: number };
    const account = await this.credits.ensureAccount(request.organizationId, 'USER', request.requesterId);
    await this.credits.allocate(account.id, payload.amount, actor?.id ?? null, `Approved additional credits (request ${request.id})`, {
      expiresAt: new Date(Date.now() + payload.validDays * 86_400_000), referenceType: 'ApprovalRequest', referenceId: request.id,
    });
    await this.approvals.complete(request.id);
  }

  // ── budgets ──

  @Get('budgets') @RequireAnyPermission('budgets.manage', 'credits.view', 'reports.financial')
  budgetsList(@CurrentUser() user: AuthUser, @Query() q: BudgetQuery) {
    if (user.scope === 'SELF' || user.scope === 'DEPARTMENT') throw new AppError(403, 'FORBIDDEN', 'Company-level scope required');
    return this.budgets.utilisation(user.organizationId, q.period ?? BudgetsService.period(), { companyIds: user.companyIds, scopeType: q.scopeType }).then((rows) => rows.filter((r) => r.scopeType !== 'ORGANIZATION' || user.scope === 'ORGANIZATION'));
  }

  @Put('budgets') @RequirePermissions('budgets.manage')
  async upsertBudget(@CurrentUser() user: AuthUser, @Body() dto: BudgetDto, @ReqMeta() meta: RequestMeta) {
    const companyId = await this.assertOwner(user, dto.scopeType, dto.scopeId);
    const providerKey = dto.providerKey ?? '*';
    if (providerKey !== '*' && !(await this.prisma.provider.count({ where: { key: providerKey } }))) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown provider');
    const data = { ...dto, providerKey, organizationId: user.organizationId };
    const budget = await this.prisma.budgetAllocation.upsert({
      where: { scopeType_scopeId_providerKey_period: { scopeType: dto.scopeType, scopeId: dto.scopeId, providerKey, period: dto.period } },
      create: data, update: data,
    });
    await this.audit.log({ action: 'budget.saved', actor: user, companyId, targetType: 'BudgetAllocation', targetId: budget.id, changes: dto, meta });
    return budget;
  }

  @Delete('budgets/:id') @HttpCode(204) @RequirePermissions('budgets.manage')
  async deleteBudget(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const budget = await this.prisma.budgetAllocation.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!budget) throw new AppError(404, 'NOT_FOUND', 'Budget not found');
    const companyId = await this.assertOwner(user, budget.scopeType, budget.scopeId);
    await this.prisma.budgetAllocation.delete({ where: { id } });
    await this.audit.log({ action: 'budget.deleted', actor: user, companyId, targetType: 'BudgetAllocation', targetId: id, changes: budget, meta });
  }
}
