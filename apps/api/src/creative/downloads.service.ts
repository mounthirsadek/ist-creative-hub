import { Injectable } from '@nestjs/common';
import { ApprovalRequest, DownloadRequest, Prisma } from '@prisma/client';
import { ApprovalOutcome, ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { BudgetsService } from '../credits/budgets.service';
import { CreditsService } from '../credits/credits.service';
import { DownloadTicket, ProviderError } from '../providers/provider.types';
import { ProvidersService } from '../providers/providers.service';
import { SettingsService } from '../settings/settings.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.controller';

export interface CreateDownloadInput {
  providerKey: string;
  resourceId?: string;
  resourceUrl?: string;
  resourceType?: string;
  fileFormat?: string;
  projectId?: string | null;
  justification?: string;
  confirmDuplicate?: boolean;
}

const TERMINAL_BAD = ['FAILED', 'REJECTED', 'CANCELLED', 'EXPIRED'] as const;
const serialize = (r: DownloadRequest) => ({ ...r, fileSizeBytes: r.fileSizeBytes?.toString() ?? null });

/**
 * Download workflow (spec §10):
 *  1 select/submit → 2 permissions → 3 subscription entitlement → 4 limits & credits → 5 approval rule →
 *  6 authorised workflow (provider API, or manual official-site workflow) → 7 record actual usage →
 *  8 register licence info → 9 employee receives a one-time provider URL or the official provider link.
 *
 * Provider files are never stored or re-served by this application: every delivery is a fresh, tracked
 * provider transaction, so download tracking, credit consumption and licensing obligations cannot be bypassed.
 */
@Injectable()
export class DownloadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: ProvidersService,
    private readonly credits: CreditsService,
    private readonly budgets: BudgetsService,
    private readonly approvals: ApprovalsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly settings: SettingsService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
  ) {
    this.approvals.registerHandler('DOWNLOAD', (request, outcome) => this.onDecision(request, outcome));
  }

  async create(user: AuthUser, input: CreateDownloadInput, idempotencyKey: string, meta: RequestMeta) {
    // Idempotency: replaying the same key returns the original request and never charges twice.
    const replay = await this.prisma.downloadRequest.findUnique({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } } });
    if (replay) return { request: serialize(replay), replayed: true, ticket: null as DownloadTicket | null, instructions: this.instructions(replay) };

    const r = await this.providers.resolve(user, input.providerKey);
    const capability = r.adapter.capabilities().download;
    if (capability === 'unsupported') throw new AppError(400, 'PROVIDER_UNSUPPORTED', `${r.provider.name} does not support downloads through this application`);
    const workflow = capability === 'manual' ? 'MANUAL' : 'API';

    // Server-side resolution of what is being requested — client-supplied titles / URLs are not trusted.
    let resourceId: string, resourceTitle: string, resourceUrl: string, resourceType = input.resourceType, premium: boolean | null = null;
    if (workflow === 'MANUAL') {
      if (!input.resourceUrl || !r.adapter.parseResourceUrl) throw new AppError(400, 'VALIDATION_ERROR', 'Submit the official item URL');
      let parsed;
      try {
        parsed = r.adapter.parseResourceUrl(input.resourceUrl);
      } catch (err) {
        throw new AppError(400, 'INVALID_RESOURCE_URL', (err as Error).message);
      }
      ({ resourceId, title: resourceTitle, canonicalUrl: resourceUrl } = parsed);
    } else {
      if (!input.resourceId) throw new AppError(400, 'VALIDATION_ERROR', 'resourceId is required');
      const detail = await this.providers.call(user, r, 'detail', () => r.adapter.getResource!(r.ctx, input.resourceId!, input.resourceType));
      resourceId = detail.id; resourceTitle = detail.title; resourceUrl = detail.sourceUrl; resourceType = detail.type; premium = detail.premium;
    }

    // Project assignment.
    const requireProject = (await this.settings.get(user.organizationId, 'credits.requireProjectForDownloads')).enabled;
    if (!input.projectId && requireProject) throw new AppError(400, 'PROJECT_REQUIRED', 'Select the project this resource is for');
    if (input.projectId) {
      const project = await this.scope.assertProject(user, input.projectId);
      if (project.companyId !== user.companyId) throw new AppError(400, 'VALIDATION_ERROR', 'The project belongs to another company');
      if (['COMPLETED', 'ARCHIVED'].includes(project.status)) throw new AppError(409, 'PROJECT_CLOSED', 'This project is closed');
    }

    // Subscription entitlement: seat-based providers require the employee's own licensed seat.
    let subscriptionId: string | null = null;
    if (workflow === 'MANUAL') {
      const seat = await this.subscriptions.activeSeat(user.id, input.providerKey);
      if (!seat) throw new AppError(403, 'NO_LICENSED_SEAT', `You do not hold an active ${r.provider.name} seat. Ask an administrator to assign one.`);
      subscriptionId = seat.subscriptionId;
    }

    // Duplicate detection (separate from idempotency): the same resource requested again recently.
    const windowHours = (await this.settings.get(user.organizationId, 'downloads.duplicateWindowHours')).hours;
    const duplicate = await this.prisma.downloadRequest.findFirst({
      where: { userId: user.id, providerKey: input.providerKey, resourceId, status: { notIn: [...TERMINAL_BAD] }, createdAt: { gte: new Date(Date.now() - windowHours * 3_600_000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (duplicate && !input.confirmDuplicate) {
      throw new AppError(409, 'DUPLICATE_REQUEST', `You already requested this resource on ${duplicate.createdAt.toISOString().slice(0, 10)}. Confirm to request it again (this may consume credits again).`, { existingRequestId: duplicate.id, status: duplicate.status });
    }

    const estimatedCredits = r.adapter.estimateDownloadCredits(r.ctx, resourceType);
    const ctx = { organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, projectId: input.projectId ?? null, providerKey: input.providerKey };
    await this.budgets.assertWithinLimits(ctx, { credits: estimatedCredits, downloads: 1 });

    const monthlyCredits = (await this.prisma.usageRecord.aggregate({ where: { userId: user.id, success: true, occurredAt: { gte: CreditsService.startOfMonth() } }, _sum: { credits: true } }))._sum.credits ?? 0;
    const approvalCtx = { ...ctx, subscriptionId, resourceType, creditCost: estimatedCredits, monthlyCredits };
    const evaluation = await this.approvals.evaluate('DOWNLOAD', approvalCtx);
    // Employees who may only *request* downloads always need a decision, whatever the rules say.
    const needsApproval = evaluation.required || !user.permissions.has('downloads.execute');

    let request: DownloadRequest;
    try {
      request = await this.prisma.downloadRequest.create({
        data: {
          userId: user.id, companyId: user.companyId, departmentId: user.departmentId, projectId: input.projectId ?? null, providerKey: input.providerKey, connectionId: r.connection.id, subscriptionId,
          resourceId, resourceTitle, resourceUrl, resourceType, fileFormat: input.fileFormat, estimatedCredits, workflow, idempotencyKey, justification: input.justification,
          status: needsApproval ? 'PENDING_APPROVAL' : workflow === 'MANUAL' ? 'AWAITING_EMPLOYEE' : 'APPROVED', approvalStatus: needsApproval ? 'PENDING' : 'NOT_REQUIRED',
        },
      });
    } catch (err) {
      if ((err as any)?.code === 'P2002') {
        const existing = await this.prisma.downloadRequest.findUniqueOrThrow({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } } });
        return { request: serialize(existing), replayed: true, ticket: null, instructions: this.instructions(existing) };
      }
      throw err;
    }

    try {
      const reservationGroupId = await this.credits.reserve({ ...ctx, amount: estimatedCredits, referenceType: 'DownloadRequest', referenceId: request.id });
      request = await this.prisma.downloadRequest.update({ where: { id: request.id }, data: { reservationGroupId } });
    } catch (err) {
      await this.prisma.downloadRequest.delete({ where: { id: request.id } });
      throw err;
    }

    await this.audit.log({ action: 'download.requested', actor: user, targetType: 'DownloadRequest', targetId: request.id, changes: { provider: input.providerKey, resourceId, resourceTitle, projectId: input.projectId, estimatedCredits, workflow, needsApproval, premium }, meta });

    if (needsApproval) {
      const approval = await this.approvals.create({
        type: 'DOWNLOAD', ctx: approvalCtx, rule: evaluation.required ? evaluation.rule : null, subjectType: 'DownloadRequest', subjectId: request.id,
        title: `${user.fullName} requests "${resourceTitle}" from ${r.provider.name}`, summary: input.justification, payload: { resourceUrl, resourceType, estimatedCredits, projectId: input.projectId },
      });
      request = await this.prisma.downloadRequest.update({ where: { id: request.id }, data: { approvalRequestId: approval.id } });
      return { request: serialize(request), replayed: false, ticket: null, instructions: this.instructions(request) };
    }
    if (workflow === 'API') {
      const done = await this.execute(user, request.id, meta);
      return { ...done, replayed: false };
    }
    return { request: serialize(request), replayed: false, ticket: null, instructions: this.instructions(request) };
  }

  private instructions(r: DownloadRequest) {
    if (r.workflow !== 'MANUAL') return null;
    return {
      officialUrl: r.resourceUrl,
      steps: [
        'Open the official item page and sign in with your own assigned seat.',
        'Download the item and, when prompted, register the licence for the project named in this request.',
        'Return here and confirm the download so the licence record is registered.',
      ],
      canProceed: r.status === 'AWAITING_EMPLOYEE',
    };
  }

  async load(user: AuthUser, id: string) {
    const request = await this.prisma.downloadRequest.findUnique({ where: { id }, include: { transactions: { orderBy: { executedAt: 'desc' } } } });
    if (!request) throw new AppError(404, 'NOT_FOUND', 'Download request not found');
    if (request.userId !== user.id) {
      if (!user.permissions.has('downloads.view_all') && !user.permissions.has('approvals.decide')) throw new AppError(404, 'NOT_FOUND', 'Download request not found');
      this.scope.assertRow(user, request, { ownerOnlyBelowCompany: true });
    }
    return request;
  }

  /** Step 6-9 for API providers: obtains a one-time provider URL. The provider call is made exactly once. */
  async execute(user: AuthUser, id: string, meta: RequestMeta) {
    const request = await this.prisma.downloadRequest.findUnique({ where: { id } });
    if (!request || request.userId !== user.id) throw new AppError(404, 'NOT_FOUND', 'Download request not found');
    if (request.workflow !== 'API') throw new AppError(409, 'MANUAL_WORKFLOW', 'This provider uses the manual workflow — download on the official site and confirm it here');
    // Atomic claim prevents two concurrent executions (double click, two tabs) from both hitting the provider.
    const claimed = await this.prisma.downloadRequest.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'PROCESSING' } });
    if (claimed.count !== 1) throw new AppError(409, 'INVALID_STATE', request.status === 'COMPLETED' ? 'This download was already delivered. Submit a new request to download again.' : `This request is ${request.status.toLowerCase().replace(/_/g, ' ')}`);

    let ticket: DownloadTicket;
    try {
      const r = await this.providers.resolve(user, request.providerKey);
      try {
        ticket = await r.adapter.getDownload!(r.ctx, request.resourceId, { type: request.resourceType ?? undefined, format: request.fileFormat ?? undefined });
      } catch (err) {
        if (err instanceof ProviderError) await this.providers.recordFailure(user, r, 'download', err);
        throw err;
      }
    } catch (err) {
      const message = (err as Error).message;
      await this.prisma.$transaction([
        this.prisma.downloadRequest.update({ where: { id }, data: { status: 'FAILED', failureReason: message.slice(0, 500) } }),
        this.prisma.downloadTransaction.create({ data: { downloadRequestId: id, userId: user.id, companyId: request.companyId, providerKey: request.providerKey, success: false, deliveredVia: 'PROVIDER_URL', error: message.slice(0, 500) } }),
      ]);
      await this.credits.release(request.reservationGroupId, 'Download failed — reservation released');
      await this.audit.log({ action: 'download.failed', actor: user, targetType: 'DownloadRequest', targetId: id, result: 'FAILURE', changes: { error: message }, meta });
      if (err instanceof AppError) throw err;
      throw new AppError(502, 'DOWNLOAD_FAILED', err instanceof ProviderError ? err.message : 'The download could not be completed. No credits were consumed.');
    }
    const completed = await this.complete(user, request, { deliveredVia: 'PROVIDER_URL', providerReference: ticket.providerReference, fileType: ticket.format ?? request.fileFormat ?? undefined, fileSizeBytes: ticket.sizeBytes }, meta);
    return { request: serialize(completed), ticket, instructions: null };
  }

  /** Manual workflow: the employee confirms they downloaded the item on the official site with their own seat. */
  async report(user: AuthUser, id: string, dto: { fileFormat?: string; licenseType?: string; certificateAssetId?: string; notes?: string }, meta: RequestMeta) {
    const request = await this.prisma.downloadRequest.findUnique({ where: { id } });
    if (!request || request.userId !== user.id) throw new AppError(404, 'NOT_FOUND', 'Download request not found');
    if (request.workflow !== 'MANUAL') throw new AppError(409, 'INVALID_STATE', 'Only manual-workflow requests are reported by the employee');
    const claimed = await this.prisma.downloadRequest.updateMany({ where: { id, status: 'AWAITING_EMPLOYEE' }, data: { status: 'PROCESSING', reportedAt: new Date() } });
    if (claimed.count !== 1) throw new AppError(409, 'INVALID_STATE', `This request is ${request.status.toLowerCase().replace(/_/g, ' ')}`);
    if (dto.certificateAssetId && !(await this.prisma.asset.count({ where: { id: dto.certificateAssetId, companyId: request.companyId, kind: 'LICENSE_CERTIFICATE', deletedAt: null } }))) {
      await this.prisma.downloadRequest.update({ where: { id }, data: { status: 'AWAITING_EMPLOYEE' } });
      throw new AppError(400, 'VALIDATION_ERROR', 'Licence certificate not found');
    }
    const completed = await this.complete(user, request, { deliveredVia: 'OFFICIAL_LINK', fileType: dto.fileFormat, licenseType: dto.licenseType, certificateAssetId: dto.certificateAssetId, notes: dto.notes }, meta);
    return { request: serialize(completed), ticket: null, instructions: null };
  }

  /** Steps 7-8: records actual usage, settles credits and registers the licence record. */
  private async complete(user: AuthUser, request: DownloadRequest, d: { deliveredVia: string; providerReference?: string; fileType?: string; fileSizeBytes?: number; licenseType?: string; certificateAssetId?: string; notes?: string }, meta: RequestMeta) {
    const r = await this.providers.findConnection(user.organizationId, request.companyId, request.providerKey);
    const adapter = r.connection ? this.providers.adapterFor(request.providerKey, r.connection.mode) : null;
    const license = adapter?.licenseInfo(request.resourceType ?? undefined);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: request.companyId }, select: { name: true, legalName: true } });
    const credits = request.estimatedCredits;
    const cost = await this.settings.creditCost(user.organizationId, credits);
    const completed = await this.prisma.$transaction(async (tx) => {
      const licenseRow = adapter?.isMock ? null : await tx.assetLicense.create({
        data: {
          companyId: request.companyId, projectId: request.projectId, providerKey: request.providerKey, licenseHolder: company.legalName ?? company.name, resourceId: request.resourceId, resourceTitle: request.resourceTitle,
          licenseType: d.licenseType ?? license?.type ?? 'Provider licence', licenseDate: new Date(), usageRestrictions: license?.summary, sourceUrl: request.resourceUrl, certificateAssetId: d.certificateAssetId, downloadRequestId: request.id, registeredById: user.id, notes: d.notes,
        },
      });
      await tx.downloadTransaction.create({ data: { downloadRequestId: request.id, userId: user.id, companyId: request.companyId, providerKey: request.providerKey, success: true, creditsCharged: credits, providerReference: d.providerReference, fileType: d.fileType, fileSizeBytes: d.fileSizeBytes === undefined ? undefined : BigInt(d.fileSizeBytes), deliveredVia: d.deliveredVia } });
      await tx.usageRecord.create({
        data: { organizationId: user.organizationId, companyId: request.companyId, departmentId: request.departmentId, userId: user.id, projectId: request.projectId, providerKey: request.providerKey, type: 'DOWNLOAD', credits, costAmount: new Prisma.Decimal(cost.amount), costCurrency: cost.currency, isMock: !!adapter?.isMock, costIsEstimate: true, referenceType: 'DownloadRequest', referenceId: request.id, metadata: { resourceId: request.resourceId, title: request.resourceTitle, isMock: adapter?.isMock ?? false } },
      });
      return tx.downloadRequest.update({ where: { id: request.id }, data: { status: 'COMPLETED', completedAt: new Date(), actualCredits: credits, licenseId: licenseRow?.id, fileFormat: d.fileType ?? request.fileFormat, fileSizeBytes: d.fileSizeBytes === undefined ? undefined : BigInt(d.fileSizeBytes) } });
    });
    // The provider does not report per-download cost, so consumption is settled at the internal estimate and flagged as such.
    await this.credits.settle(request.reservationGroupId, credits, { confirmed: false, description: 'Download settled at internal estimate' });
    await this.approvals.complete(request.approvalRequestId);
    await this.audit.log({ action: 'download.completed', actor: user, targetType: 'DownloadRequest', targetId: request.id, changes: { deliveredVia: d.deliveredVia, credits, licenseId: completed.licenseId }, meta });
    return completed;
  }

  async cancel(user: AuthUser, id: string, meta: RequestMeta) {
    const request = await this.prisma.downloadRequest.findUnique({ where: { id } });
    if (!request || request.userId !== user.id) throw new AppError(404, 'NOT_FOUND', 'Download request not found');
    const claimed = await this.prisma.downloadRequest.updateMany({ where: { id, status: { in: ['PENDING_APPROVAL', 'APPROVED', 'AWAITING_EMPLOYEE'] } }, data: { status: 'CANCELLED', approvalStatus: request.approvalStatus === 'PENDING' ? 'CANCELLED' : request.approvalStatus } });
    if (claimed.count !== 1) throw new AppError(409, 'INVALID_STATE', 'This request can no longer be cancelled');
    await this.credits.release(request.reservationGroupId, 'Request cancelled');
    await this.approvals.cancelForSubject('DownloadRequest', id, user);
    await this.audit.log({ action: 'download.cancelled', actor: user, targetType: 'DownloadRequest', targetId: id, meta });
  }

  private async onDecision(approval: ApprovalRequest, outcome: ApprovalOutcome) {
    const request = await this.prisma.downloadRequest.findUnique({ where: { id: approval.subjectId } });
    if (!request || request.status !== 'PENDING_APPROVAL') return;
    if (outcome === 'APPROVED') {
      await this.prisma.downloadRequest.update({ where: { id: request.id }, data: { approvalStatus: 'APPROVED', status: request.workflow === 'MANUAL' ? 'AWAITING_EMPLOYEE' : 'APPROVED' } });
      return;
    }
    const status = outcome === 'REJECTED' ? 'REJECTED' : outcome === 'EXPIRED' ? 'EXPIRED' : 'CANCELLED';
    await this.prisma.downloadRequest.update({ where: { id: request.id }, data: { approvalStatus: status, status } });
    await this.credits.release(request.reservationGroupId, `Request ${status.toLowerCase()}`);
  }

  serialize = serialize;
  instructionsFor = (r: DownloadRequest) => this.instructions(r);
}
