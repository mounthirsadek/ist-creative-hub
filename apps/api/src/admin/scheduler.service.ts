import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ApprovalsService } from '../approvals/approvals.service';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import { loadEnv } from '../config/env';
import { GenerationsService } from '../creative/generations.service';
import { BudgetsService } from '../credits/budgets.service';
import { CreditsService } from '../credits/credits.service';
import { ProvidersService } from '../providers/providers.service';
import { ScheduledReportsRunner } from '../reports/reports.controller';
import { SettingsService } from '../settings/settings.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.controller';

/**
 * Recurring maintenance. Runs only in the worker process (SCHEDULER_ENABLED) and takes a Redis lock per task,
 * so several worker replicas never run the same task concurrently. Every task is idempotent.
 */
@Injectable()
export class SchedulerService {
  private readonly logger = new Logger('Scheduler');
  static enabled = false;

  constructor(
    private readonly redis: RedisService, private readonly prisma: PrismaService, private readonly subscriptions: SubscriptionsService, private readonly approvals: ApprovalsService,
    private readonly credits: CreditsService, private readonly budgets: BudgetsService, private readonly generations: GenerationsService, private readonly providers: ProvidersService,
    private readonly reports: ScheduledReportsRunner, private readonly settings: SettingsService,
  ) {}

  private async guarded(name: string, ttlMs: number, task: () => Promise<unknown>) {
    if (!SchedulerService.enabled) return;
    const release = loadEnv().QUEUE_DRIVER === 'inline' ? async () => undefined : await this.redis.lock(`cron:${name}`, ttlMs);
    if (!release) return;
    try {
      const result = await task();
      this.logger.log({ msg: 'task finished', task: name, result });
    } catch (err) {
      this.logger.error({ msg: 'task failed', task: name, error: (err as Error).message });
    } finally {
      await release();
    }
  }

  @Cron(CronExpression.EVERY_HOUR) subscriptionReminders() { return this.guarded('subscription-reminders', 10 * 60_000, () => this.subscriptions.sendExpiryReminders()); }
  @Cron(CronExpression.EVERY_10_MINUTES) approvalExpiry() { return this.guarded('approval-expiry', 5 * 60_000, () => this.approvals.expireDue()); }
  @Cron(CronExpression.EVERY_10_MINUTES) temporaryCredits() { return this.guarded('temporary-credits', 5 * 60_000, () => this.credits.expireTemporaryAllocations()); }
  @Cron('5 0 1 * *') monthlyCredits() { return this.guarded('monthly-credits', 30 * 60_000, () => this.credits.runMonthlyCycle()); }
  /** Safety net: also checked hourly so a missed 1st-of-month run is caught (the cycle is idempotent per period). */
  @Cron('35 * * * *') monthlyCreditsCatchUp() { return this.guarded('monthly-credits', 30 * 60_000, () => this.credits.runMonthlyCycle()); }
  @Cron(CronExpression.EVERY_HOUR) budgetThresholds() { return this.guarded('budget-thresholds', 10 * 60_000, () => this.budgets.checkThresholds()); }
  @Cron(CronExpression.EVERY_5_MINUTES) jobRecovery() { return this.guarded('job-recovery', 4 * 60_000, () => this.generations.recoverStuck()); }
  @Cron(CronExpression.EVERY_30_MINUTES) providerHealth() { return this.guarded('provider-health', 10 * 60_000, () => this.providers.healthCheckAll()); }
  @Cron(CronExpression.EVERY_10_MINUTES) scheduledReports() { return this.guarded('scheduled-reports', 9 * 60_000, () => this.reports.runDue()); }

  /** Data retention: removes expired sessions and old operational rows per the retention setting. Audit logs are never deleted here. */
  @Cron('15 2 * * *') retention() {
    return this.guarded('retention', 60 * 60_000, async () => {
      const now = Date.now();
      const tokens = await this.prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date(now - 7 * 86_400_000) } }, { revokedAt: { lt: new Date(now - 30 * 86_400_000) } }] } });
      let notifications = 0, usage = 0;
      for (const org of await this.prisma.organization.findMany({ select: { id: true } })) {
        const r = await this.settings.get(org.id, 'retention');
        notifications += (await this.prisma.notification.deleteMany({ where: { user: { organizationId: org.id }, createdAt: { lt: new Date(now - r.notificationDays * 86_400_000) } } })).count;
        usage += (await this.prisma.usageRecord.deleteMany({ where: { organizationId: org.id, type: { in: ['SEARCH', 'RESOURCE_VIEW'] }, occurredAt: { lt: new Date(now - 90 * 86_400_000) } } })).count;
      }
      return { tokens: tokens.count, notifications, browsingRecords: usage };
    });
  }
}
