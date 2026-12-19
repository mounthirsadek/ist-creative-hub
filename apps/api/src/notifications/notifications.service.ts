import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../common/prisma.service';
import { loadEnv } from '../config/env';

export interface NotifyInput {
  type: string;
  title: string;
  body: string;
  severity?: 'info' | 'success' | 'warning' | 'error';
  link?: string;
  data?: Record<string, unknown>;
  /** When set, the same event is delivered at most once per recipient. */
  dedupeKey?: string;
  email?: boolean;
  /** Also post to the configured Slack / Teams channel webhooks. */
  channel?: boolean;
}

export const NOTIFICATION_EVENTS = [
  'download.approval_requested', 'download.approved', 'download.rejected', 'generation.completed', 'generation.failed',
  'credits.low', 'credits.limit_reached', 'subscription.expiring', 'provider.connection_failure', 'budget.threshold',
  'security.unauthorized_access', 'account.suspended', 'approval.requested', 'approval.decided', 'report.scheduled',
] as const;

@Injectable()
export class NotificationsService {
  private readonly env = loadEnv();
  private readonly logger = new Logger('Notifications');
  private transporter?: nodemailer.Transporter;

  constructor(private readonly prisma: PrismaService) {
    if (this.env.SMTP_HOST) {
      this.transporter = nodemailer.createTransport({
        host: this.env.SMTP_HOST,
        port: this.env.SMTP_PORT,
        secure: this.env.SMTP_SECURE,
        auth: this.env.SMTP_USER ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASSWORD } : undefined,
      });
    }
  }

  get emailConfigured() {
    return !!this.transporter;
  }

  async notify(userIds: string[], input: NotifyInput) {
    const unique = [...new Set(userIds)].filter(Boolean);
    if (!unique.length) return 0;
    let delivered = 0;
    const users = await this.prisma.user.findMany({ where: { id: { in: unique }, status: 'ACTIVE', deletedAt: null }, select: { id: true, email: true, organizationId: true } });
    for (const user of users) {
      try {
        await this.prisma.notification.create({
          data: {
            userId: user.id, type: input.type, severity: input.severity ?? 'info', title: input.title, body: input.body, link: input.link,
            data: (input.data ?? {}) as Prisma.InputJsonValue, dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${user.id}` : undefined,
          },
        });
      } catch (err) {
        if ((err as any)?.code === 'P2002') continue; // already delivered (dedupe)
        this.logger.error(`Failed to store notification: ${(err as Error).message}`);
        continue;
      }
      delivered++;
      if (input.email) await this.sendMail([user.email], input.title, `${input.body}${input.link ? `\n\n${this.env.WEB_ORIGIN.split(',')[0]}${input.link}` : ''}`);
    }
    // Channel posts follow the same de-duplication as in-app notifications: nothing new delivered → nothing posted.
    if (input.channel && delivered > 0) await this.postToChannels(users[0].organizationId, input);
    return delivered;
  }

  /** Notifies every active holder of a permission, optionally restricted to a company / department. */
  async notifyPermission(organizationId: string, permissionKey: string, input: NotifyInput, filter: { companyId?: string; departmentId?: string | null; roleKey?: string | null; excludeUserId?: string } = {}) {
    const users = await this.prisma.user.findMany({
      where: {
        organizationId, status: 'ACTIVE', deletedAt: null, id: filter.excludeUserId ? { not: filter.excludeUserId } : undefined,
        roles: { some: { role: { ...(filter.roleKey ? { key: filter.roleKey } : {}), permissions: { some: { permission: { key: permissionKey } } } } } },
      },
      select: { id: true, companyId: true, departmentId: true, roles: { select: { role: { select: { scope: true } } } } },
    });
    const recipients = users.filter((u) => {
      const scopes = u.roles.map((r) => r.role.scope);
      if (scopes.includes('ORGANIZATION')) return true;
      if (filter.companyId && u.companyId !== filter.companyId) return false;
      if (scopes.includes('COMPANY')) return true;
      return filter.departmentId ? u.departmentId === filter.departmentId : false;
    });
    return this.notify(recipients.map((u) => u.id), input);
  }

  async sendMail(to: string[], subject: string, text: string, attachments?: { filename: string; content: Buffer }[]) {
    if (!this.transporter || !to.length) return false;
    try {
      await this.transporter.sendMail({ from: this.env.MAIL_FROM, to, subject: `[IST Creative Hub] ${subject}`, text, attachments });
      return true;
    } catch (err) {
      this.logger.error(`E-mail delivery failed: ${(err as Error).message}`);
      return false;
    }
  }

  /** Optional Slack / Microsoft Teams incoming-webhook delivery, configured in System Settings. */
  private async postToChannels(organizationId: string, input: NotifyInput) {
    const setting = await this.prisma.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: 'notifications.channels' } } });
    const cfg = (setting?.value ?? {}) as { slackWebhookUrl?: string; teamsWebhookUrl?: string; events?: string[] };
    if (cfg.events?.length && !cfg.events.includes(input.type)) return;
    const text = `*${input.title}*\n${input.body}`;
    const targets: [string | undefined, unknown][] = [
      [cfg.slackWebhookUrl, { text }],
      [cfg.teamsWebhookUrl, { '@type': 'MessageCard', '@context': 'https://schema.org/extensions', summary: input.title, title: input.title, text: input.body }],
    ];
    for (const [url, payload] of targets) {
      if (!url || !/^https:\/\//.test(url)) continue;
      try {
        await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(8000) });
      } catch (err) {
        this.logger.warn(`Channel webhook delivery failed: ${(err as Error).message}`);
      }
    }
  }
}
