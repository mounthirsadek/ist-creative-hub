import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ApprovalRequest, GenerationJob, GenerationType, Prisma } from '@prisma/client';
import { ApprovalOutcome, ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CryptoService } from '../common/crypto.service';
import { RequestMeta } from '../common/decorators';
import { PrincipalService } from '../common/guards';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { loadEnv } from '../config/env';
import { BudgetsService, USAGE_FOR_GENERATION } from '../credits/budgets.service';
import { CreditsService } from '../credits/credits.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ProviderError, TaskResult } from '../providers/provider.types';
import { ProvidersService } from '../providers/providers.service';
import { QueueService } from '../queue/queue.service';
import { SettingsService } from '../settings/settings.service';
import { StorageService } from '../storage/storage.service';

export interface CreateGenerationInput {
  providerKey: string;
  type: GenerationType;
  model: string;
  prompt?: string;
  projectId?: string | null;
  aspectRatio?: string;
  resolution?: string;
  numOutputs?: number;
  referenceAssetIds?: string[];
  params?: Record<string, unknown>;
}

const PERMISSION_FOR: Record<GenerationType, string> = {
  TEXT_TO_IMAGE: 'ai.generate_image', IMAGE_TO_IMAGE: 'ai.generate_image', TEXT_TO_VIDEO: 'ai.generate_video', IMAGE_TO_VIDEO: 'ai.generate_video',
  UPSCALE: 'ai.upscale', REMOVE_BACKGROUND: 'ai.upscale', EXPAND: 'ai.upscale', EDIT: 'ai.generate_image', PROMPT_ENHANCE: 'ai.generate_image',
};
const SUBMIT = 'generation.submit';
const POLL = 'generation.poll';
const MAX_POLLS = 240;
const pollDelay = (n: number) => Math.min(15_000, 1500 + n * 1000);
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'video/mp4': 'mp4' };

/**
 * Asynchronous AI job pipeline.
 *
 *   create → [approval] → QUEUED → submit (exactly once) → SUBMITTED/PROCESSING → poll / webhook → COMPLETED | FAILED
 *
 * Duplicate-charge protections:
 *  - Idempotency-Key per user on creation.
 *  - The submit step atomically claims the job (QUEUED → SUBMITTED) before calling the provider, and queue jobs
 *    have attempts=1, so a provider POST is never repeated — not on worker crash, not on timeout.
 *  - If the outcome of a submission is unknown (network failure mid-request) the job is marked FAILED with a
 *    reconciliation note instead of being re-sent; credits stay unsettled and are released.
 *  - A retry is always an explicit employee action that creates a new job with a new idempotency key.
 */
@Injectable()
export class GenerationsService implements OnModuleInit {
  private readonly env = loadEnv();
  private readonly logger = new Logger('Generations');

  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: ProvidersService,
    private readonly credits: CreditsService,
    private readonly budgets: BudgetsService,
    private readonly approvals: ApprovalsService,
    private readonly queue: QueueService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly principals: PrincipalService,
    private readonly crypto: CryptoService,
  ) {
    this.approvals.registerHandler('GENERATION', (request, outcome) => this.onDecision(request, outcome));
  }

  onModuleInit() {
    this.queue.register<{ jobId: string }>(SUBMIT, ({ jobId }) => this.processSubmit(jobId));
    this.queue.register<{ jobId: string }>(POLL, ({ jobId }) => this.processPoll(jobId));
  }

  async create(user: AuthUser, input: CreateGenerationInput, idempotencyKey: string, meta: RequestMeta) {
    const replay = await this.prisma.generationJob.findUnique({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } } });
    if (replay) return { job: replay, replayed: true };

    if (!user.permissions.has(PERMISSION_FOR[input.type])) throw new AppError(403, 'FORBIDDEN', 'Your role does not allow this type of AI job');
    const r = await this.providers.resolve(user, input.providerKey);
    const model = r.models.find((m) => m.key === input.model && m.type === input.type);
    if (!model) throw new AppError(403, 'MODEL_NOT_ALLOWED', 'This model is not enabled for you or does not support the requested operation');

    const numOutputs = input.numOutputs ?? 1;
    if (numOutputs < 1 || numOutputs > model.maxOutputs) throw new AppError(400, 'VALIDATION_ERROR', `This model supports 1-${model.maxOutputs} outputs per job`);
    if (model.aspectRatios && input.aspectRatio && !model.aspectRatios.includes(input.aspectRatio)) throw new AppError(400, 'VALIDATION_ERROR', 'Unsupported aspect ratio for this model');
    if (model.resolutions && input.resolution && !model.resolutions.includes(input.resolution)) throw new AppError(400, 'VALIDATION_ERROR', 'Unsupported resolution / scale for this model');
    const needsPrompt = ['TEXT_TO_IMAGE', 'TEXT_TO_VIDEO', 'IMAGE_TO_IMAGE', 'EDIT', 'PROMPT_ENHANCE'].includes(input.type);
    if (needsPrompt && !input.prompt?.trim()) throw new AppError(400, 'VALIDATION_ERROR', 'A prompt is required');

    // Reference images must be assets the caller can see inside their own company.
    const referenceAssetIds = [...new Set(input.referenceAssetIds ?? [])];
    if (model.requiresReferenceImage && !referenceAssetIds.length) throw new AppError(400, 'VALIDATION_ERROR', 'Upload a reference image for this tool');
    if (referenceAssetIds.length) {
      const assets = await this.prisma.asset.findMany({ where: { id: { in: referenceAssetIds }, companyId: user.companyId, deletedAt: null, mimeType: { startsWith: 'image/' }, scanStatus: { in: ['CLEAN', 'SKIPPED'] } } });
      if (assets.length !== referenceAssetIds.length) throw new AppError(400, 'VALIDATION_ERROR', 'One or more reference images were not found');
      if (assets.some((a) => a.kind === 'THIRD_PARTY_SOURCE')) throw new AppError(400, 'VALIDATION_ERROR', 'Third-party source assets cannot be used as AI reference images');
    }

    const requireProject = (await this.settings.get(user.organizationId, 'credits.requireProjectForGenerations')).enabled;
    if (!input.projectId && requireProject && input.type !== 'PROMPT_ENHANCE') throw new AppError(400, 'PROJECT_REQUIRED', 'Select the project this generation is for');
    if (input.projectId) {
      const project = await this.scope.assertProject(user, input.projectId);
      if (project.companyId !== user.companyId) throw new AppError(400, 'VALIDATION_ERROR', 'The project belongs to another company');
      if (['COMPLETED', 'ARCHIVED'].includes(project.status)) throw new AppError(409, 'PROJECT_CLOSED', 'This project is closed');
    }

    const estimatedCredits = r.adapter.estimateGenerationCredits(r.ctx, model.key, numOutputs);
    const ctx = { organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, projectId: input.projectId ?? null, providerKey: input.providerKey };
    await this.budgets.assertWithinLimits(ctx, { credits: estimatedCredits, downloads: 0 });
    const monthlyCredits = (await this.prisma.usageRecord.aggregate({ where: { userId: user.id, success: true, occurredAt: { gte: CreditsService.startOfMonth() } }, _sum: { credits: true } }))._sum.credits ?? 0;
    const approvalCtx = { ...ctx, resourceType: input.type, creditCost: estimatedCredits, monthlyCredits };
    const evaluation = await this.approvals.evaluate('GENERATION', approvalCtx);

    let job: GenerationJob;
    try {
      job = await this.prisma.generationJob.create({
        data: {
          userId: user.id, companyId: user.companyId, departmentId: user.departmentId, projectId: input.projectId ?? null, providerKey: input.providerKey, connectionId: r.connection.id,
          type: input.type, model: model.key, prompt: input.prompt?.trim(), params: (input.params ?? {}) as Prisma.InputJsonValue, referenceAssetIds, aspectRatio: input.aspectRatio, resolution: input.resolution,
          numOutputs, estimatedCredits, status: evaluation.required ? 'PENDING_APPROVAL' : 'QUEUED', isMock: r.adapter.isMock, idempotencyKey,
        },
      });
    } catch (err) {
      if ((err as any)?.code === 'P2002') return { job: await this.prisma.generationJob.findUniqueOrThrow({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } } }), replayed: true };
      throw err;
    }
    try {
      const reservationGroupId = await this.credits.reserve({ ...ctx, amount: estimatedCredits, referenceType: 'GenerationJob', referenceId: job.id });
      job = await this.prisma.generationJob.update({ where: { id: job.id }, data: { reservationGroupId } });
    } catch (err) {
      await this.prisma.generationJob.delete({ where: { id: job.id } });
      throw err;
    }
    await this.audit.log({ action: 'generation.created', actor: user, targetType: 'GenerationJob', targetId: job.id, changes: { provider: input.providerKey, type: input.type, model: model.key, numOutputs, estimatedCredits, projectId: input.projectId, needsApproval: evaluation.required, isMock: r.adapter.isMock }, meta });

    if (evaluation.required) {
      const approval = await this.approvals.create({ type: 'GENERATION', ctx: approvalCtx, rule: evaluation.rule, subjectType: 'GenerationJob', subjectId: job.id, title: `${user.fullName} requests ${model.name} (${estimatedCredits} credits)`, summary: input.prompt?.slice(0, 300), payload: { model: model.key, type: input.type, numOutputs } });
      job = await this.prisma.generationJob.update({ where: { id: job.id }, data: { approvalRequestId: approval.id } });
    } else {
      await this.queue.add(SUBMIT, { jobId: job.id }, { jobId: `submit-${job.id}` });
    }
    return { job, replayed: false };
  }

  private async onDecision(approval: ApprovalRequest, outcome: ApprovalOutcome) {
    const job = await this.prisma.generationJob.findUnique({ where: { id: approval.subjectId } });
    if (!job || job.status !== 'PENDING_APPROVAL') return;
    if (outcome === 'APPROVED') {
      await this.prisma.generationJob.update({ where: { id: job.id }, data: { status: 'QUEUED' } });
      await this.queue.add(SUBMIT, { jobId: job.id }, { jobId: `submit-${job.id}` });
      return;
    }
    await this.prisma.generationJob.update({ where: { id: job.id }, data: { status: outcome === 'REJECTED' ? 'REJECTED' : 'CANCELLED', error: `Approval ${outcome.toLowerCase()}`, completedAt: new Date() } });
    await this.credits.release(job.reservationGroupId, `Approval ${outcome.toLowerCase()}`);
  }

  // ── worker: submit ──

  async processSubmit(jobId: string) {
    // Atomic claim: whoever flips QUEUED → SUBMITTED owns the single provider submission.
    const claimed = await this.prisma.generationJob.updateMany({ where: { id: jobId, status: 'QUEUED' }, data: { status: 'SUBMITTED', submittedAt: new Date(), progress: 5 } });
    if (claimed.count !== 1) return;
    const job = await this.prisma.generationJob.findUniqueOrThrow({ where: { id: jobId } });
    const principal = await this.principals.load(job.userId);
    if (!principal) return this.fail(job, 'The employee account is no longer active', false);

    let result: TaskResult;
    try {
      const r = await this.providers.resolve(principal, job.providerKey);
      const assets = await this.prisma.asset.findMany({ where: { id: { in: job.referenceAssetIds }, companyId: job.companyId, deletedAt: null } });
      const referenceImages = await Promise.all(job.referenceAssetIds.map(async (id) => {
        const asset = assets.find((a) => a.id === id);
        if (!asset) throw new AppError(400, 'VALIDATION_ERROR', 'A reference image is no longer available');
        return { base64: (await this.storage.get(asset.storageKey)).toString('base64'), mimeType: asset.mimeType };
      }));
      const params = { ...(job.params as Record<string, unknown>) };
      if (assets[0]) params.imageUrl = await this.storage.signedUrl(assets[0].storageKey, { ttlSeconds: 900, inline: true, contentType: assets[0].mimeType });
      const webhookUrl = this.env.WEBHOOK_SECRET && !r.adapter.isMock && r.adapter.capabilities().webhooks === 'supported' ? `${this.env.API_PUBLIC_URL}/api/v1/webhooks/magnific/${this.webhookToken(job.id)}/${job.id}` : undefined;
      try {
        result = await r.adapter.generate!(r.ctx, { type: job.type, model: job.model, prompt: job.prompt ?? undefined, aspectRatio: job.aspectRatio ?? undefined, resolution: job.resolution ?? undefined, numOutputs: job.numOutputs, referenceImages, params, webhookUrl });
      } catch (err) {
        if (err instanceof ProviderError) {
          await this.providers.recordFailure(principal, r, 'generate', err);
          // DISCONNECTED = the request may or may not have reached the provider. Never resend; flag for reconciliation.
          const unknown = err.status === 'DISCONNECTED';
          return this.fail(job, unknown ? `Submission outcome unknown (${err.message}). Not retried automatically to avoid a duplicate charge — check the provider dashboard before retrying.` : err.message, false);
        }
        throw err;
      }
    } catch (err) {
      return this.fail(job, (err as Error).message, false);
    }

    await this.prisma.generationJob.update({ where: { id: jobId }, data: { providerTaskId: result.taskId, status: result.state === 'COMPLETED' || result.state === 'FAILED' ? 'PROCESSING' : 'PROCESSING', progress: Math.max(10, result.progress ?? 10) } });
    if (result.state === 'COMPLETED' || result.state === 'FAILED') return this.finish(await this.prisma.generationJob.findUniqueOrThrow({ where: { id: jobId } }), result);
    await this.queue.add(POLL, { jobId }, { delayMs: pollDelay(0), jobId: `poll-${jobId}-0` });
  }

  // ── worker: controlled polling ──

  async processPoll(jobId: string) {
    const job = await this.prisma.generationJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'PROCESSING' || !job.providerTaskId) return;
    const principal = await this.principals.load(job.userId);
    let result: TaskResult;
    try {
      const { provider, connection } = await this.providers.findConnection((await this.prisma.company.findUniqueOrThrow({ where: { id: job.companyId } })).organizationId, job.companyId, job.providerKey);
      if (!connection) throw new ProviderError('DISCONNECTED', `${provider.name} is not connected`);
      const adapter = this.providers.adapterFor(job.providerKey, connection.mode);
      result = await adapter.getTask!(this.providers.context(connection), job.type, job.model, job.providerTaskId);
    } catch (err) {
      // Status checks are free and idempotent, so transient failures simply reschedule the next poll.
      this.logger.warn(`Poll failed for job ${jobId}: ${(err as Error).message}`);
      result = { taskId: job.providerTaskId, state: 'PROCESSING' };
    }
    if (result.state === 'COMPLETED' || result.state === 'FAILED') return this.finish(job, result);
    const pollCount = job.pollCount + 1;
    if (pollCount >= MAX_POLLS) return this.fail(job, 'Timed out waiting for the provider. The job may still complete on the provider side — check the provider dashboard before retrying.', !!principal);
    await this.prisma.generationJob.updateMany({ where: { id: jobId, status: 'PROCESSING' }, data: { pollCount, progress: Math.max(job.progress, Math.min(95, result.progress ?? job.progress + 3)) } });
    await this.queue.add(POLL, { jobId }, { delayMs: pollDelay(pollCount), jobId: `poll-${jobId}-${pollCount}` });
  }

  /** Called by the provider webhook: we never trust the body, we just poll the task immediately. */
  async onWebhook(token: string, jobId: string) {
    if (!this.env.WEBHOOK_SECRET || !this.crypto.safeEqual(token, this.webhookToken(jobId))) throw new AppError(404, 'NOT_FOUND', 'Not found');
    await this.queue.add(POLL, { jobId }, { jobId: `poll-${jobId}-wh-${Date.now()}` });
  }

  private webhookToken(jobId: string) {
    return this.crypto.hmac(this.env.WEBHOOK_SECRET ?? '', `generation:${jobId}`);
  }

  private async finish(job: GenerationJob, result: TaskResult) {
    if (result.state === 'FAILED') return this.fail(job, result.error ?? 'The provider reported a failure', true);
    // Atomic claim so a webhook and a poll arriving together store the outputs only once.
    const claimed = await this.prisma.generationJob.updateMany({ where: { id: job.id, status: 'PROCESSING', completedAt: null }, data: { completedAt: new Date(), progress: 97 } });
    if (claimed.count !== 1) return;
    try {
      let index = 0;
      for (const output of result.outputs ?? []) {
        if (output.text !== undefined) {
          await this.prisma.generationOutput.create({ data: { jobId: job.id, index: index++, text: output.text.slice(0, 10_000) } });
          continue;
        }
        let body: Buffer, mimeType = output.mimeType ?? 'image/png';
        if (output.dataBase64) body = Buffer.from(output.dataBase64, 'base64');
        else if (output.url?.startsWith('https://')) {
          const res = await fetch(output.url, { signal: AbortSignal.timeout(120_000) });
          if (!res.ok) throw new Error(`Could not retrieve output ${index + 1} from the provider (${res.status})`);
          body = Buffer.from(await res.arrayBuffer());
          mimeType = res.headers.get('content-type')?.split(';')[0] ?? mimeType;
        } else continue;
        const ext = EXT[mimeType] ?? 'bin';
        const storageKey = `companies/${job.companyId}/ai/${job.id}/${index}.${ext}`;
        await this.storage.put(storageKey, body, mimeType);
        const asset = await this.prisma.asset.create({
          data: { companyId: job.companyId, projectId: job.projectId, uploadedById: job.userId, kind: 'AI_OUTPUT', title: `${job.isMock ? '[MOCK] ' : ''}${(job.prompt ?? job.model).slice(0, 80)} #${index + 1}`, description: job.prompt, tags: ['ai', job.model, ...(job.isMock ? ['mock'] : [])], storageKey, fileName: `${job.id}-${index + 1}.${ext}`, mimeType, sizeBytes: body.length, checksum: this.crypto.sha256(body), scanStatus: 'SKIPPED', providerKey: job.providerKey },
        });
        await this.prisma.generationOutput.create({ data: { jobId: job.id, index: index++, assetId: asset.id, storageKey, mimeType, sizeBytes: body.length } });
      }
      if (!index) throw new Error('The provider returned no outputs');
    } catch (err) {
      await this.prisma.generationJob.update({ where: { id: job.id }, data: { completedAt: null } });
      return this.fail(job, `Outputs could not be stored: ${(err as Error).message}`, true);
    }
    const confirmed = result.providerCredits !== undefined;
    const actual = result.providerCredits ?? job.estimatedCredits;
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: job.companyId }, select: { organizationId: true } });
    const cost = await this.settings.creditCost(company.organizationId, actual);
    await this.prisma.$transaction([
      this.prisma.generationJob.update({ where: { id: job.id }, data: { status: 'COMPLETED', progress: 100, actualCredits: actual } }),
      this.prisma.usageRecord.create({ data: { organizationId: company.organizationId, companyId: job.companyId, departmentId: job.departmentId, userId: job.userId, projectId: job.projectId, providerKey: job.providerKey, type: USAGE_FOR_GENERATION[job.type], isMock: job.isMock, credits: actual, costAmount: new Prisma.Decimal(cost.amount), costCurrency: cost.currency, costIsEstimate: !confirmed, referenceType: 'GenerationJob', referenceId: job.id, metadata: { model: job.model, numOutputs: job.numOutputs, isMock: job.isMock } } }),
    ]);
    await this.credits.settle(job.reservationGroupId, actual, { confirmed });
    await this.approvals.complete(job.approvalRequestId);
    await this.notifications.notify([job.userId], { type: 'generation.completed', severity: 'success', title: 'AI generation completed', body: `${job.model}: ${(job.prompt ?? '').slice(0, 100) || job.type}`, link: `/ai-workspace?job=${job.id}` });
  }

  /** Marks a job failed and releases its reservation. `providerMayHaveCharged` is recorded for reconciliation. */
  private async fail(job: GenerationJob, error: string, providerMayHaveCharged: boolean) {
    const claimed = await this.prisma.generationJob.updateMany({ where: { id: job.id, status: { in: ['QUEUED', 'SUBMITTED', 'PROCESSING'] } }, data: { status: 'FAILED', error: error.slice(0, 1000), completedAt: new Date() } });
    if (claimed.count !== 1) return;
    await this.credits.release(job.reservationGroupId, 'Generation failed — reservation released');
    const company = await this.prisma.company.findUnique({ where: { id: job.companyId }, select: { organizationId: true } });
    if (company) await this.prisma.usageRecord.create({ data: { organizationId: company.organizationId, companyId: job.companyId, departmentId: job.departmentId, userId: job.userId, projectId: job.projectId, providerKey: job.providerKey, type: USAGE_FOR_GENERATION[job.type], isMock: job.isMock, credits: 0, success: false, referenceType: 'GenerationJob', referenceId: job.id, metadata: { model: job.model, error: error.slice(0, 300), needsReconciliation: providerMayHaveCharged && !job.isMock } } });
    await this.notifications.notify([job.userId], { type: 'generation.failed', severity: 'error', title: 'AI generation failed', body: error.slice(0, 200), link: `/ai-workspace?job=${job.id}` });
  }

  // ── employee actions ──

  async load(user: AuthUser, id: string) {
    const job = await this.prisma.generationJob.findUnique({ where: { id }, include: { outputs: { orderBy: { index: 'asc' } } } });
    if (!job) throw new AppError(404, 'NOT_FOUND', 'Job not found');
    if (job.userId !== user.id) {
      if (!user.permissions.has('ai.view_all') && !user.permissions.has('approvals.decide')) throw new AppError(404, 'NOT_FOUND', 'Job not found');
      this.scope.assertRow(user, job, { ownerOnlyBelowCompany: true });
    }
    const outputs = await Promise.all(job.outputs.map(async (o) => ({ ...o, previewUrl: o.storageKey ? await this.storage.signedUrl(o.storageKey, { inline: true, contentType: o.mimeType ?? undefined, fileName: `output-${o.index + 1}` }) : null })));
    return { ...job, outputs };
  }

  async cancel(user: AuthUser, id: string, meta: RequestMeta) {
    const job = await this.prisma.generationJob.findUnique({ where: { id } });
    if (!job || job.userId !== user.id) throw new AppError(404, 'NOT_FOUND', 'Job not found');
    const claimed = await this.prisma.generationJob.updateMany({ where: { id, status: { in: ['PENDING_APPROVAL', 'QUEUED'] } }, data: { status: 'CANCELLED', completedAt: new Date(), error: 'Cancelled by the employee' } });
    if (claimed.count !== 1) {
      if (['SUBMITTED', 'PROCESSING'].includes(job.status)) throw new AppError(409, 'CANCEL_UNSUPPORTED', 'This job was already submitted to the provider, which does not support cancellation. It will finish and be charged normally.');
      throw new AppError(409, 'INVALID_STATE', 'This job can no longer be cancelled');
    }
    await this.credits.release(job.reservationGroupId, 'Job cancelled');
    await this.approvals.cancelForSubject('GenerationJob', id, user);
    await this.audit.log({ action: 'generation.cancelled', actor: user, targetType: 'GenerationJob', targetId: id, meta });
  }

  /** Explicit employee-initiated retry of a failed job: a brand-new job with its own idempotency key. */
  async retry(user: AuthUser, id: string, idempotencyKey: string, meta: RequestMeta) {
    const job = await this.prisma.generationJob.findUnique({ where: { id } });
    if (!job || job.userId !== user.id) throw new AppError(404, 'NOT_FOUND', 'Job not found');
    if (job.status !== 'FAILED') throw new AppError(409, 'INVALID_STATE', 'Only failed jobs can be retried');
    return this.create(user, { providerKey: job.providerKey, type: job.type, model: job.model, prompt: job.prompt ?? undefined, projectId: job.projectId, aspectRatio: job.aspectRatio ?? undefined, resolution: job.resolution ?? undefined, numOutputs: job.numOutputs, referenceAssetIds: job.referenceAssetIds, params: job.params as Record<string, unknown> }, idempotencyKey, meta);
  }

  /** Recovery sweep (scheduler): re-arms polling for jobs whose poll chain was lost, and fails jobs stuck before submission completed. */
  async recoverStuck() {
    const now = Date.now();
    const processing = await this.prisma.generationJob.findMany({ where: { status: 'PROCESSING', providerTaskId: { not: null }, updatedAt: { lt: new Date(now - 2 * 60_000) } }, take: 100 });
    for (const j of processing) await this.queue.add(POLL, { jobId: j.id }, { jobId: `poll-${j.id}-rec-${now}` });
    const queued = await this.prisma.generationJob.findMany({ where: { status: 'QUEUED', updatedAt: { lt: new Date(now - 5 * 60_000) } }, take: 100 });
    for (const j of queued) await this.queue.add(SUBMIT, { jobId: j.id }, { jobId: `submit-${j.id}-rec-${now}` });
    // SUBMITTED without a task id for 10+ minutes = the worker died mid-submission. Never resubmit.
    const orphaned = await this.prisma.generationJob.findMany({ where: { status: 'SUBMITTED', providerTaskId: null, updatedAt: { lt: new Date(now - 10 * 60_000) } }, take: 100 });
    for (const j of orphaned) await this.fail(j, 'Submission was interrupted and its outcome is unknown. Not retried automatically to avoid a duplicate charge — check the provider dashboard before retrying.', true);
    return { repolled: processing.length, requeued: queued.length, orphaned: orphaned.length };
  }
}
