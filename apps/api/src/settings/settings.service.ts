import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';

/** Typed defaults for organization-level settings. Stored values override these. */
export const SETTING_DEFAULTS = {
  /** Rates are expressed as "units of base currency per 1 unit of the listed currency". Maintained manually by Finance. */
  currencies: { base: 'AED', rates: { AED: 1, USD: 3.6725, EUR: 4.0, GBP: 4.65, SAR: 0.979 } as Record<string, number> },
  /** Internal accounting value of one credit. This is an ESTIMATE used for cost allocation, not a provider invoice figure. */
  'credits.unitCost': { amount: 0.01, currency: 'USD' },
  'downloads.duplicateWindowHours': { hours: 24 },
  'notifications.channels': { slackWebhookUrl: '', teamsWebhookUrl: '', events: [] as string[] },
  'subscriptions.reminderDays': { days: [30, 15, 7, 3, 1] },
  'retention': { auditLogDays: 2555, usageRecordDays: 1095, notificationDays: 180, generationOutputDays: 730 },
  /** `licenseHolder` is the legal name written on licence records; the organization name is used while it is empty. */
  'branding': { productName: 'IST Creative Hub', supportEmail: '', licenseHolder: '' },
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
export const SECRET_SETTINGS: SettingKey[] = ['notifications.channels'];
/** Fields that are write-only through the API. Reads return SECRET_MASK when a value is stored; sending the mask back keeps the stored value. */
export const SECRET_FIELDS: Partial<Record<SettingKey, string[]>> = { 'notifications.channels': ['slackWebhookUrl', 'teamsWebhookUrl'] };
export const SECRET_MASK = '••••••••';

export function maskSetting<T extends object>(key: SettingKey, value: T): T {
  const out = { ...value } as Record<string, unknown>;
  for (const f of SECRET_FIELDS[key] ?? []) if (out[f]) out[f] = SECRET_MASK;
  return out as T;
}

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get<K extends SettingKey>(organizationId: string, key: K): Promise<(typeof SETTING_DEFAULTS)[K]> {
    const row = await this.prisma.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key } } });
    return { ...SETTING_DEFAULTS[key], ...((row?.value as object) ?? {}) } as (typeof SETTING_DEFAULTS)[K];
  }

  async licenseHolder(organizationId: string) {
    const { licenseHolder } = await this.get(organizationId, 'branding');
    return licenseHolder || (await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } })).name;
  }

  async all(organizationId: string) {
    const rows = await this.prisma.systemSetting.findMany({ where: { organizationId } });
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(SETTING_DEFAULTS) as SettingKey[]) {
      const row = rows.find((r) => r.key === key);
      out[key] = maskSetting(key, { ...SETTING_DEFAULTS[key], ...((row?.value as object) ?? {}) });
    }
    return out;
  }

  async set(organizationId: string, key: SettingKey, input: object, userId: string) {
    const value = { ...input } as Record<string, unknown>;
    const secretFields = SECRET_FIELDS[key] ?? [];
    if (secretFields.some((f) => value[f] === SECRET_MASK)) {
      const current = (await this.get(organizationId, key)) as Record<string, unknown>;
      for (const f of secretFields) if (value[f] === SECRET_MASK) value[f] = current[f];
    }
    return this.prisma.systemSetting.upsert({
      where: { organizationId_key: { organizationId, key } },
      create: { organizationId, key, value: value as Prisma.InputJsonValue, updatedById: userId, isSecret: SECRET_SETTINGS.includes(key) },
      update: { value: value as Prisma.InputJsonValue, updatedById: userId },
    });
  }

  /** Converts money between configured currencies. Throws for unknown currencies instead of guessing. */
  async convert(organizationId: string, amount: number, from: string, to: string): Promise<number> {
    if (from === to) return amount;
    const { rates } = await this.get(organizationId, 'currencies');
    const f = (rates as Record<string, number>)[from];
    const t = (rates as Record<string, number>)[to];
    if (!f || !t) throw new Error(`No exchange rate configured for ${!f ? from : to}`);
    return Math.round(((amount * f) / t) * 100) / 100;
  }

  /** Estimated money value of a number of credits (always an estimate). */
  async creditCost(organizationId: string, credits: number) {
    const unit = await this.get(organizationId, 'credits.unitCost');
    return { amount: Math.round(credits * unit.amount * 10000) / 10000, currency: unit.currency };
  }
}
