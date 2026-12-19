import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApprovalStatus, ApprovalType, Prisma } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { ApprovalsService } from './approvals.service';

class ApprovalQuery extends PageQuery {
  @IsOptional() @IsEnum(ApprovalStatus) status?: ApprovalStatus;
  @IsOptional() @IsEnum(ApprovalType) type?: ApprovalType;
  /** `mine` = requests I submitted, `inbox` = requests I can decide. */
  @IsOptional() @IsIn(['mine', 'inbox']) view?: 'mine' | 'inbox';
}

class DecisionDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
}

class RuleDto {
  @IsString() @MaxLength(120) name: string;
  @IsEnum(ApprovalType) type: ApprovalType;
  @IsOptional() @IsInt() @Min(0) priority?: number;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsString() companyId?: string | null;
  @IsOptional() @IsString() departmentId?: string | null;
  @IsOptional() @IsString() userId?: string | null;
  @IsOptional() @IsString() providerKey?: string | null;
  @IsOptional() @IsString() subscriptionId?: string | null;
  @IsOptional() @IsString() resourceType?: string | null;
  @IsOptional() @IsString() projectId?: string | null;
  @IsOptional() @IsInt() @Min(0) minCreditCost?: number | null;
  @IsOptional() @IsInt() @Min(0) minMonthlyCredits?: number | null;
  @IsOptional() @IsBoolean() autoApprove?: boolean;
  @IsOptional() @IsString() approverRoleKey?: string | null;
  @IsOptional() @IsString() approverUserId?: string | null;
  @IsOptional() @IsInt() @Min(1) expiresAfterHours?: number;
}

@ApiTags('Approvals') @ApiBearerAuth()
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService, private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: ApprovalQuery) {
    const base: Prisma.ApprovalRequestWhereInput = { organizationId: user.organizationId, status: q.status, type: q.type };
    const inbox = q.view !== 'mine' && user.permissions.has('approvals.decide') && user.scope !== 'SELF';
    const where: Prisma.ApprovalRequestWhereInput = inbox
      ? { ...base, ...(this.scope.where(user, { department: 'departmentId' }) as object), ...(q.view === 'inbox' ? { requesterId: { not: user.id } } : {}) }
      : { ...base, requesterId: user.id };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.approvalRequest.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { decisions: { orderBy: { createdAt: 'asc' } } } }),
      this.prisma.approvalRequest.count({ where }),
    ]);
    const people = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.requesterId, ...r.decisions.map((d) => d.actorId ?? '')]))] } }, select: { id: true, fullName: true, email: true } });
    const name = (id?: string | null) => people.find((p) => p.id === id)?.fullName ?? null;
    return paged(rows.map((r) => ({ ...r, requesterName: name(r.requesterId), canDecide: r.status === 'PENDING' && this.approvals.canDecide(user, r), decisions: r.decisions.map((d) => ({ ...d, actorName: name(d.actorId) })) })), total, q);
  }

  @Get('rules') @RequirePermissions('approvals.manage_rules')
  rules(@CurrentUser() user: AuthUser) {
    return this.prisma.approvalRule.findMany({
      where: { organizationId: user.organizationId, ...(user.scope === 'ORGANIZATION' ? {} : { companyId: user.companyId }) },
      orderBy: [{ type: 'asc' }, { priority: 'asc' }],
    });
  }

  private assertRuleScope(user: AuthUser, companyId?: string | null) {
    if (user.scope === 'ORGANIZATION') {
      if (companyId) this.scope.assertCompany(user, companyId);
      return;
    }
    if (user.scope !== 'COMPANY' || companyId !== user.companyId) throw new AppError(403, 'FORBIDDEN', 'You can only manage approval rules for your own company');
  }

  @Post('rules') @RequirePermissions('approvals.manage_rules')
  async createRule(@CurrentUser() user: AuthUser, @Body() dto: RuleDto, @ReqMeta() meta: RequestMeta) {
    this.assertRuleScope(user, dto.companyId);
    const rule = await this.prisma.approvalRule.create({ data: { ...dto, organizationId: user.organizationId } });
    await this.audit.log({ action: 'approval_rule.created', actor: user, companyId: rule.companyId, targetType: 'ApprovalRule', targetId: rule.id, changes: dto, meta });
    return rule;
  }

  @Patch('rules/:id') @RequirePermissions('approvals.manage_rules')
  async updateRule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: RuleDto, @ReqMeta() meta: RequestMeta) {
    const existing = await this.prisma.approvalRule.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Rule not found');
    this.assertRuleScope(user, existing.companyId);
    this.assertRuleScope(user, dto.companyId === undefined ? existing.companyId : dto.companyId);
    const rule = await this.prisma.approvalRule.update({ where: { id }, data: dto });
    await this.audit.log({ action: 'approval_rule.updated', actor: user, companyId: rule.companyId, targetType: 'ApprovalRule', targetId: id, changes: { before: existing, after: dto }, meta });
    return rule;
  }

  @Delete('rules/:id') @HttpCode(204) @RequirePermissions('approvals.manage_rules')
  async deleteRule(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const existing = await this.prisma.approvalRule.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Rule not found');
    this.assertRuleScope(user, existing.companyId);
    await this.prisma.approvalRule.delete({ where: { id } });
    await this.audit.log({ action: 'approval_rule.deleted', actor: user, companyId: existing.companyId, targetType: 'ApprovalRule', targetId: id, changes: existing, meta });
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const r = await this.approvals.get(user, id);
    return { ...r, canDecide: r.status === 'PENDING' && this.approvals.canDecide(user, r) };
  }

  @Post(':id/decision') @HttpCode(200) @RequirePermissions('approvals.decide')
  decide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DecisionDto, @ReqMeta() meta: RequestMeta) {
    return this.approvals.decide(user, id, dto.decision, dto.comment, meta);
  }

  @Post(':id/cancel') @HttpCode(204)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    return this.approvals.cancel(user, id, meta);
  }
}
