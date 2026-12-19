import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ApprovalRequest, ApprovalRule, ApprovalStatus, ApprovalType, Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { NotificationsService } from '../notifications/notifications.service';

export interface ApprovalContext {
  organizationId: string;
  companyId: string;
  departmentId?: string | null;
  userId: string;
  providerKey?: string | null;
  subscriptionId?: string | null;
  resourceType?: string | null;
  projectId?: string | null;
  creditCost?: number;
  /** Credits the requester already consumed this month (for consumption-based rules). */
  monthlyCredits?: number;
}

export type ApprovalOutcome = 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';
export type ApprovalHandler = (request: ApprovalRequest, outcome: ApprovalOutcome, actor: AuthUser | null, comment?: string) => Promise<void>;

/** Types that always need a human decision when no rule matches, and the extra permission the approver must hold. */
const TYPE_POLICY: Record<ApprovalType, { defaultRequired: boolean; extraPermission?: string }> = {
  DOWNLOAD: { defaultRequired: false },
  GENERATION: { defaultRequired: false },
  CREDIT_ALLOCATION: { defaultRequired: true, extraPermission: 'credits.manage' },
  SUBSCRIPTION_PURCHASE: { defaultRequired: true, extraPermission: 'subscriptions.manage' },
};

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger('Approvals');
  private readonly handlers = new Map<ApprovalType, ApprovalHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  registerHandler(type: ApprovalType, handler: ApprovalHandler) {
    this.handlers.set(type, handler);
  }

  static matches(rule: ApprovalRule, ctx: ApprovalContext): boolean {
    const eq = (ruleValue: string | null, actual?: string | null) => ruleValue === null || ruleValue === actual;
    return (
      eq(rule.companyId, ctx.companyId) && eq(rule.departmentId, ctx.departmentId) && eq(rule.userId, ctx.userId) &&
      eq(rule.providerKey, ctx.providerKey) && eq(rule.subscriptionId, ctx.subscriptionId) && eq(rule.resourceType, ctx.resourceType) &&
      eq(rule.projectId, ctx.projectId) &&
      (rule.minCreditCost === null || (ctx.creditCost ?? 0) >= rule.minCreditCost) &&
      (rule.minMonthlyCredits === null || (ctx.monthlyCredits ?? 0) >= rule.minMonthlyCredits)
    );
  }

  /** First matching enabled rule (lowest priority number) decides. */
  async evaluate(type: ApprovalType, ctx: ApprovalContext): Promise<{ required: boolean; rule: ApprovalRule | null }> {
    const rules = await this.prisma.approvalRule.findMany({ where: { organizationId: ctx.organizationId, type, enabled: true }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] });
    const rule = rules.find((r) => ApprovalsService.matches(r, ctx)) ?? null;
    if (!rule) return { required: TYPE_POLICY[type].defaultRequired, rule: null };
    return { required: !rule.autoApprove, rule };
  }

  async create(input: { type: ApprovalType; ctx: ApprovalContext; rule: ApprovalRule | null; subjectType: string; subjectId: string; title: string; summary?: string; payload?: Record<string, unknown> }) {
    const { ctx, rule } = input;
    const request = await this.prisma.approvalRequest.create({
      data: {
        organizationId: ctx.organizationId, companyId: ctx.companyId, departmentId: ctx.departmentId, requesterId: ctx.userId, type: input.type,
        ruleId: rule?.id, approverRoleKey: rule?.approverRoleKey, approverUserId: rule?.approverUserId, subjectType: input.subjectType, subjectId: input.subjectId,
        title: input.title, summary: input.summary, creditCost: ctx.creditCost ?? 0, payload: (input.payload ?? {}) as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + (rule?.expiresAfterHours ?? 72) * 3_600_000),
        decisions: { create: { actorId: ctx.userId, fromStatus: 'NOT_REQUIRED', toStatus: 'PENDING', comment: 'Request submitted' } },
      },
    });
    const note = { type: input.type === 'DOWNLOAD' ? 'download.approval_requested' : 'approval.requested', title: 'Approval requested', body: input.title, link: `/approvals?id=${request.id}`, email: true, channel: true, data: { approvalRequestId: request.id } };
    if (rule?.approverUserId) await this.notifications.notify([rule.approverUserId], note);
    else await this.notifications.notifyPermission(ctx.organizationId, TYPE_POLICY[input.type].extraPermission ?? 'approvals.decide', note, { companyId: ctx.companyId, departmentId: ctx.departmentId, roleKey: rule?.approverRoleKey, excludeUserId: ctx.userId });
    return request;
  }

  /** Whether `user` is entitled to decide this request. */
  canDecide(user: AuthUser, request: ApprovalRequest): boolean {
    if (!user.permissions.has('approvals.decide')) return false;
    if (request.requesterId === user.id) return false; // segregation of duties
    if (!this.scope.canAccessCompany(user, request.companyId)) return false;
    if (user.scope === 'SELF') return false;
    if (user.scope === 'DEPARTMENT' && request.departmentId !== user.departmentId) return false;
    const extra = TYPE_POLICY[request.type].extraPermission;
    if (extra && !user.permissions.has(extra)) return false;
    if (request.approverUserId) return request.approverUserId === user.id || user.scope === 'ORGANIZATION';
    if (request.approverRoleKey) return user.roleKeys.includes(request.approverRoleKey) || user.roleKeys.includes('super_admin');
    return true;
  }

  async get(user: AuthUser, id: string) {
    const request = await this.prisma.approvalRequest.findUnique({ where: { id }, include: { decisions: { orderBy: { createdAt: 'asc' } } } });
    if (!request || request.organizationId !== user.organizationId) throw new NotFoundException('Approval request not found');
    if (request.requesterId !== user.id && !this.canDecide(user, request) && !(user.permissions.has('audit.view') && this.scope.canAccessCompany(user, request.companyId))) {
      throw new NotFoundException('Approval request not found');
    }
    return request;
  }

  async decide(user: AuthUser, id: string, outcome: 'APPROVED' | 'REJECTED', comment: string | undefined, meta: RequestMeta) {
    const request = await this.get(user, id);
    if (!this.canDecide(user, request)) throw new ForbiddenException(request.requesterId === user.id ? 'You cannot decide your own request' : 'You are not an approver for this request');
    if (outcome === 'REJECTED' && !comment?.trim()) throw new AppError(400, 'COMMENT_REQUIRED', 'A comment is required when rejecting a request');
    await this.transition(request, outcome, user, comment);
    await this.audit.log({ action: `approval.${outcome.toLowerCase()}`, actor: user, companyId: request.companyId, targetType: 'ApprovalRequest', targetId: id, changes: { type: request.type, subjectId: request.subjectId, comment }, meta });
    await this.notifications.notify([request.requesterId], {
      type: request.type === 'DOWNLOAD' ? `download.${outcome.toLowerCase()}` : 'approval.decided',
      severity: outcome === 'APPROVED' ? 'success' : 'warning',
      title: `Request ${outcome.toLowerCase()}`,
      body: `${request.title}${comment ? ` — "${comment}"` : ''}`,
      link: `/approvals?id=${request.id}`,
      email: true,
    });
    return this.get(user, id);
  }

  async cancel(user: AuthUser, id: string, meta: RequestMeta) {
    const request = await this.get(user, id);
    if (request.requesterId !== user.id) throw new ForbiddenException('Only the requester can cancel a request');
    await this.transition(request, 'CANCELLED', user, 'Cancelled by requester');
    await this.audit.log({ action: 'approval.cancelled', actor: user, companyId: request.companyId, targetType: 'ApprovalRequest', targetId: id, meta });
  }

  /** Atomic PENDING → outcome transition followed by the subject handler. */
  private async transition(request: ApprovalRequest, outcome: ApprovalOutcome, actor: AuthUser | null, comment?: string) {
    const claimed = await this.prisma.approvalRequest.updateMany({ where: { id: request.id, status: 'PENDING' }, data: { status: outcome, decidedAt: new Date() } });
    if (claimed.count !== 1) throw new AppError(409, 'ALREADY_DECIDED', 'This request has already been decided');
    await this.prisma.approvalDecision.create({ data: { approvalRequestId: request.id, actorId: actor?.id, fromStatus: 'PENDING', toStatus: outcome, comment } });
    const handler = this.handlers.get(request.type);
    try {
      await handler?.({ ...request, status: outcome }, outcome, actor, comment);
    } catch (err) {
      this.logger.error(`Approval handler failed for ${request.id}: ${(err as Error).message}`);
      if (outcome === 'APPROVED') throw err;
    }
  }

  /** Marks an approved request as fulfilled once its subject finished. */
  async complete(id: string | null | undefined) {
    if (!id) return;
    const done = await this.prisma.approvalRequest.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'COMPLETED' } });
    if (done.count) await this.prisma.approvalDecision.create({ data: { approvalRequestId: id, fromStatus: 'APPROVED', toStatus: 'COMPLETED', comment: 'Fulfilled' } });
  }

  /** Cancels the pending approval attached to a subject (e.g. the employee cancelled their download request). */
  async cancelForSubject(subjectType: string, subjectId: string, actor: AuthUser) {
    const pending = await this.prisma.approvalRequest.findMany({ where: { subjectType, subjectId, status: 'PENDING' } });
    for (const p of pending) {
      await this.prisma.approvalRequest.update({ where: { id: p.id }, data: { status: 'CANCELLED', decidedAt: new Date() } });
      await this.prisma.approvalDecision.create({ data: { approvalRequestId: p.id, actorId: actor.id, fromStatus: 'PENDING', toStatus: 'CANCELLED', comment: 'Subject cancelled' } });
    }
  }

  async expireDue(now = new Date()) {
    const due = await this.prisma.approvalRequest.findMany({ where: { status: 'PENDING', expiresAt: { lte: now } }, take: 200 });
    for (const request of due) {
      try {
        await this.transition(request, 'EXPIRED', null, 'Expired without a decision');
        await this.notifications.notify([request.requesterId], { type: 'approval.decided', severity: 'warning', title: 'Request expired', body: request.title, link: `/approvals?id=${request.id}` });
      } catch {
        /* decided concurrently */
      }
    }
    return due.length;
  }

  statusOf(id: string): Promise<{ status: ApprovalStatus } | null> {
    return this.prisma.approvalRequest.findUnique({ where: { id }, select: { status: true } });
  }
}
