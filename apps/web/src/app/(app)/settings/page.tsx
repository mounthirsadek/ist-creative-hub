'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useApiQuery, useInvalidate } from '@/lib/query';
import { useUrlParam } from '@/lib/hooks';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { AutoForm } from '@/components/ui/auto-form';
import { Field, Input } from '@/components/ui/input';
import { Tabs, TabPanel } from '@/components/ui/tabs';
import { Alert, ErrorState, SkeletonRows } from '@/components/ui/feedback';
import { toast } from '@/components/ui/toast';
import { LanguageSwitcher, ThemeToggle } from '@/components/layout/prefs-controls';
import { DefList, Thumb } from '@/components/shared';
import { currencyCode, num, opt, req } from '@/lib/zod';
import { formatDateTime } from '@/lib/format';

export default function SettingsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const org = can('settings.manage');
  const [tabParam, setTab] = useUrlParam('tab');
  const tabs = [{ value: 'profile', label: t('settings.profileTab') }, { value: 'security', label: t('settings.securityTab') }, { value: 'appearance', label: t('settings.appearanceTab') }, { value: 'organization', label: t('settings.organizationTab'), hidden: !org }];
  const tab = tabParam && tabs.some((x) => x.value === tabParam && !x.hidden) ? tabParam : 'profile';
  return (
    <>
      <PageHeader title={t('nav.settings')} description={t('settings.subtitle')} />
      <Tabs label={t('nav.settings')} value={tab} onValueChange={setTab} tabs={tabs}>
        <TabPanel value="profile"><Profile /></TabPanel>
        <TabPanel value="security"><Security /></TabPanel>
        <TabPanel value="appearance"><Appearance /></TabPanel>
        {org ? <TabPanel value="organization"><Organization /></TabPanel> : null}
      </Tabs>
    </>
  );
}

function Profile() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  if (!user) return null;
  return (
    <Card className="max-w-3xl">
      <CardHeader title={user.fullName} description={user.jobTitle ?? undefined} />
      <CardBody>
        <DefList items={[
          { label: t('auth.email'), value: user.email },
          { label: t('employees.employeeId'), value: user.employeeId },
          { label: t('common.company'), value: user.company?.name ?? '—' },
          { label: t('common.department'), value: user.department?.name ?? '—' },
          { label: t('employees.roles'), value: <span className="flex flex-wrap gap-1.5">{user.roles.map((r) => <Badge key={r} tone="accent">{t(`roles.names.${r}`, undefined, r)}</Badge>)}</span> },
          { label: t('roles.scope'), value: t(`scope.${user.scope}`) },
          { label: t('employees.lastLogin'), value: formatDateTime(user.lastLoginAt, locale) },
        ]} />
        <p className="mt-4 text-xs leading-5 text-muted">{t('settings.profileManaged')}</p>
      </CardBody>
    </Card>
  );
}

function Security() {
  const { t } = useI18n();
  const uid = useId();
  const { user, reloadUser } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(errorMessage(e, t('common.error'))); } finally { setBusy(false); } };
  if (!user) return null;
  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title={t('auth.password')} description={t('auth.passwordPolicy')} />
        <CardBody><Link href="/change-password" className={buttonClass('outline')} data-testid="change-password-link"><KeyRound aria-hidden className="size-4" />{t('auth.changePasswordTitle')}</Link></CardBody>
      </Card>
      <Card data-testid="twofa-card">
        <CardHeader title={t('settings.twoFactor')} description={t('settings.twoFactorHint')} action={<Badge tone={user.twoFactorEnabled ? 'success' : 'neutral'}>{user.twoFactorEnabled ? t('employees.twoFactorOn') : t('employees.twoFactorOff')}</Badge>} />
        <CardBody className="space-y-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {recovery ? (
            <div data-testid="recovery-codes">
              <Alert tone="warning" title={t('settings.recoveryTitle')}>{t('settings.recoveryBody')}</Alert>
              <ul dir="ltr" className="mt-3 grid grid-cols-2 gap-2 font-mono text-sm">{recovery.map((r) => <li key={r} className="rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-center select-all">{r}</li>)}</ul>
              <Button className="mt-3" onClick={() => setRecovery(null)}>{t('settings.recoverySaved')}</Button>
            </div>
          ) : user.twoFactorEnabled ? (
            <Button variant="outline" onClick={() => setDisabling(true)} data-testid="twofa-disable"><ShieldOff aria-hidden className="size-4" />{t('settings.disable2fa')}</Button>
          ) : setup ? (
            <div className="space-y-4">
              <ol className="list-decimal space-y-1 ps-5 text-sm leading-6 text-fg/90"><li>{t('settings.setupStep1')}</li><li>{t('settings.setupStep2')}</li></ol>
              <div className="flex flex-wrap items-center gap-4">
                <Thumb src={setup.qrDataUrl} alt={t('settings.qrAlt')} className="size-40 rounded-xl border border-line bg-white p-1" />
                <div className="min-w-0 flex-1 basis-48"><p className="text-xs text-muted">{t('settings.manualKey')}</p><p dir="ltr" className="font-mono text-sm break-all text-fg select-all" data-testid="twofa-secret">{setup.secret}</p></div>
              </div>
              <Field id={`${uid}-code`} label={t('auth.verificationCode')} required>
                <Input id={`${uid}-code`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="max-w-40 text-center tracking-[0.3em]" dir="ltr" data-testid="twofa-enable-code" />
              </Field>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => { setSetup(null); setCode(''); }}>{t('common.cancel')}</Button>
                <Button disabled={code.length !== 6} loading={busy} onClick={() => run(async () => { const r = await api.post<{ recoveryCodes: string[] }>('/auth/2fa/enable', { code }); setRecovery(r.recoveryCodes); setSetup(null); setCode(''); await reloadUser(); toast.success(t('settings.twoFactorEnabled')); })} data-testid="twofa-enable">{t('settings.enable2fa')}</Button>
              </div>
            </div>
          ) : (
            <Button loading={busy} onClick={() => run(async () => setSetup(await api.post('/auth/2fa/setup')))} data-testid="twofa-setup"><ShieldCheck aria-hidden className="size-4" />{t('settings.setup2fa')}</Button>
          )}
        </CardBody>
      </Card>
      <Dialog open={disabling} onOpenChange={setDisabling} title={t('settings.disable2fa')} description={t('settings.disable2faHint')}>
        {disabling ? <AutoForm schema={z.object({ password: req(128), code: z.string().trim().min(6, 'validation.tooShort').max(32, 'validation.tooLong') })} columns={1} defaultValues={{ password: '', code: '' }} onCancel={() => setDisabling(false)} submitLabel={t('settings.disable2fa')}
          fields={[{ name: 'password', label: t('auth.currentPassword'), type: 'password', required: true, autoComplete: 'current-password' }, { name: 'code', label: t('settings.codeOrRecovery'), required: true, autoComplete: 'one-time-code' }]}
          onSubmit={async (v) => { await api.post('/auth/2fa/disable', v); await reloadUser(); setDisabling(false); toast.success(t('settings.twoFactorDisabled')); }} /> : null}
      </Dialog>
    </div>
  );
}

function Appearance() {
  const { t } = useI18n();
  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <Card><CardHeader title={t('prefs.theme')} description={t('settings.themeHint')} /><CardBody><ThemeToggle /></CardBody></Card>
      <Card><CardHeader title={t('prefs.language')} description={t('settings.languageHint')} /><CardBody><LanguageSwitcher /></CardBody></Card>
    </div>
  );
}

interface OrgSettings {
  currencies: { base: string; rates: Record<string, number> };
  'credits.unitCost': { amount: number; currency: string };
  'credits.requireProjectForDownloads': { enabled: boolean };
  'credits.requireProjectForGenerations': { enabled: boolean };
  'downloads.duplicateWindowHours': { hours: number };
  'notifications.channels': { slackWebhookUrl: string; teamsWebhookUrl: string; events: string[] };
  'subscriptions.reminderDays': { days: number[] };
  retention: { auditLogDays: number; usageRecordDays: number; notificationDays: number; generationOutputDays: number };
  branding: { productName: string; supportEmail: string };
}

const days = num({ min: 1, max: 36500, int: true });
const webhook = z.string().trim().max(500, 'validation.tooLong').regex(/^(https:\/\/\S+)?$/, 'validation.httpsUrl');
const schemas = {
  branding: z.object({ productName: req(80), supportEmail: z.string().trim().regex(/^([^\s@]+@[^\s@]+\.[^\s@]+)?$/, 'validation.email') }),
  currencies: z.object({ base: currencyCode, AED: num({ min: 0.0001 }), USD: num({ min: 0.0001 }), EUR: num({ min: 0.0001 }), GBP: num({ min: 0.0001 }), SAR: num({ min: 0.0001 }) }),
  usage: z.object({ amount: num({ min: 0 }), currency: currencyCode, requireDownloads: z.boolean(), requireGenerations: z.boolean(), hours: num({ min: 0, max: 8760, int: true }) }),
  reminders: z.object({ days: z.string().trim().regex(/^\d{1,3}(\s*,\s*\d{1,3})*$/, 'validation.dayList') }),
  retention: z.object({ auditLogDays: days, usageRecordDays: days, notificationDays: days, generationOutputDays: days }),
  channels: z.object({ slackWebhookUrl: webhook, teamsWebhookUrl: webhook, clearSlack: z.boolean(), clearTeams: z.boolean(), events: opt(1000) }),
};

function Organization() {
  const { t } = useI18n();
  const q = useApiQuery<OrgSettings>('/settings');
  const invalidate = useInvalidate();
  const put = async (key: keyof OrgSettings, value: Record<string, unknown>) => { await api.put(`/settings/${key}`, { value }); };
  const saved = () => { invalidate('/settings'); toast.success(t('settings.saved')); };
  if (q.error) return <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(q.error)} onRetry={() => void q.refetch()} retryLabel={t('common.retry')} /></Card>;
  if (!q.data) return <Card><CardBody className="pt-5"><SkeletonRows /></CardBody></Card>;
  const s = q.data;
  const stamp = q.dataUpdatedAt;
  const rate = (c: string) => (s.currencies.rates[c] !== undefined ? String(s.currencies.rates[c]) : '');
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2" data-testid="org-settings">
      <Card>
        <CardHeader title={t('settings.branding')} description={t('settings.brandingHint')} />
        <CardBody><AutoForm key={`b${stamp}`} testId="settings-branding" schema={schemas.branding} defaultValues={{ productName: s.branding.productName, supportEmail: s.branding.supportEmail }}
          fields={[{ name: 'productName', label: t('settings.productName'), required: true }, { name: 'supportEmail', label: t('settings.supportEmail'), type: 'email' }]}
          onSubmit={async (v) => { await put('branding', v); saved(); }} /></CardBody>
      </Card>
      <Card>
        <CardHeader title={t('settings.currencies')} description={t('settings.currenciesHint')} />
        <CardBody><AutoForm key={`c${stamp}`} schema={schemas.currencies} defaultValues={{ base: s.currencies.base, AED: rate('AED'), USD: rate('USD'), EUR: rate('EUR'), GBP: rate('GBP'), SAR: rate('SAR') }}
          fields={[{ name: 'base', label: t('settings.baseCurrency'), required: true, type: 'select', options: ['AED', 'USD', 'EUR', 'GBP', 'SAR'].map((c) => ({ value: c, label: c })), span: 2 },
            ...(['AED', 'USD', 'EUR', 'GBP', 'SAR'] as const).map((c) => ({ name: c, label: t('settings.rateOf', { currency: c }), required: true, type: 'number' as const, step: 'any' as const, min: 0 }))]}
          onSubmit={async (v) => { const { base, ...rates } = v; await put('currencies', { base, rates: { ...s.currencies.rates, ...rates } }); invalidate('/settings/public'); saved(); }} /></CardBody>
      </Card>
      <Card>
        <CardHeader title={t('settings.usageRules')} description={t('settings.usageRulesHint')} />
        <CardBody><AutoForm key={`u${stamp}`} schema={schemas.usage}
          defaultValues={{ amount: String(s['credits.unitCost'].amount), currency: s['credits.unitCost'].currency, requireDownloads: s['credits.requireProjectForDownloads'].enabled, requireGenerations: s['credits.requireProjectForGenerations'].enabled, hours: String(s['downloads.duplicateWindowHours'].hours) }}
          fields={[
            { name: 'amount', label: t('settings.unitCost'), required: true, type: 'number', step: 'any', min: 0, hint: t('settings.unitCostHint') },
            { name: 'currency', label: t('common.currency'), required: true, type: 'select', options: ['USD', 'AED', 'EUR'].map((c) => ({ value: c, label: c })) },
            { name: 'requireDownloads', label: t('settings.requireProjectDownloads'), type: 'switch', span: 2 },
            { name: 'requireGenerations', label: t('settings.requireProjectGenerations'), type: 'switch', span: 2 },
            { name: 'hours', label: t('settings.duplicateWindow'), required: true, type: 'number', min: 0, hint: t('settings.duplicateWindowHint') },
          ]}
          onSubmit={async (v) => {
            await put('credits.unitCost', { amount: v.amount, currency: v.currency });
            await put('credits.requireProjectForDownloads', { enabled: v.requireDownloads });
            await put('credits.requireProjectForGenerations', { enabled: v.requireGenerations });
            await put('downloads.duplicateWindowHours', { hours: v.hours });
            saved();
          }} /></CardBody>
      </Card>
      <Card>
        <CardHeader title={t('settings.retention')} description={t('settings.retentionHint')} />
        <CardBody><AutoForm key={`r${stamp}`} schema={schemas.retention} defaultValues={{ auditLogDays: String(s.retention.auditLogDays), usageRecordDays: String(s.retention.usageRecordDays), notificationDays: String(s.retention.notificationDays), generationOutputDays: String(s.retention.generationOutputDays) }}
          fields={(['auditLogDays', 'usageRecordDays', 'notificationDays', 'generationOutputDays'] as const).map((k) => ({ name: k, label: t(`settings.retentionFields.${k}`), required: true, type: 'number' as const, min: 1 }))}
          onSubmit={async (v) => { await put('retention', v); saved(); }} /></CardBody>
      </Card>
      <Card>
        <CardHeader title={t('settings.reminders')} description={t('settings.remindersHint')} />
        <CardBody><AutoForm key={`d${stamp}`} schema={schemas.reminders} columns={1} defaultValues={{ days: s['subscriptions.reminderDays'].days.join(', ') }}
          fields={[{ name: 'days', label: t('settings.reminderDays'), required: true, hint: t('settings.reminderDaysHint') }]}
          onSubmit={async (v) => { await put('subscriptions.reminderDays', { days: [...new Set(v.days.split(',').map((d) => Number(d.trim())))].sort((a, b) => b - a) }); saved(); }} /></CardBody>
      </Card>
      <Card>
        <CardHeader title={t('settings.channels')} description={t('settings.channelsHint')} />
        <CardBody><AutoForm key={`n${stamp}`} schema={schemas.channels} columns={1} defaultValues={{ slackWebhookUrl: '', teamsWebhookUrl: '', clearSlack: false, clearTeams: false, events: (s['notifications.channels'].events ?? []).join(', ') }}
          header={<Alert tone="info">{t('settings.channelsSecret')}</Alert>}
          fields={[
            { name: 'slackWebhookUrl', label: t('settings.slackWebhook'), type: 'password', placeholder: 'https://hooks.slack.com/…', autoComplete: 'off', hint: s['notifications.channels'].slackWebhookUrl ? t('settings.webhookSet') : t('settings.webhookNotSet') },
            { name: 'clearSlack', label: t('settings.removeSlack'), type: 'switch', hidden: !s['notifications.channels'].slackWebhookUrl },
            { name: 'teamsWebhookUrl', label: t('settings.teamsWebhook'), type: 'password', placeholder: 'https://…', autoComplete: 'off', hint: s['notifications.channels'].teamsWebhookUrl ? t('settings.webhookSet') : t('settings.webhookNotSet') },
            { name: 'clearTeams', label: t('settings.removeTeams'), type: 'switch', hidden: !s['notifications.channels'].teamsWebhookUrl },
            { name: 'events', label: t('settings.events'), hint: t('settings.eventsHint') },
          ]}
          onSubmit={async (v) => {
            const cur = s['notifications.channels'];
            await put('notifications.channels', {
              slackWebhookUrl: v.clearSlack ? '' : v.slackWebhookUrl || cur.slackWebhookUrl || '',
              teamsWebhookUrl: v.clearTeams ? '' : v.teamsWebhookUrl || cur.teamsWebhookUrl || '',
              events: (v.events ?? '').split(',').map((e) => e.trim()).filter(Boolean),
            });
            saved();
          }} /></CardBody>
      </Card>
    </div>
  );
}
