'use client';

import { useId, useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, KeyRound, ShieldCheck } from 'lucide-react';
import { useI18n } from '@/i18n';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import type { Connection, ConnectionOptions, ModelInfo } from '@/lib/types';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge, MockBadge, StatusBadge } from '@/components/ui/badge';
import { Alert, SkeletonRows } from '@/components/ui/feedback';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Checkbox, Switch } from '@/components/ui/toggle';
import { CapabilityList } from '@/components/capabilities';
import { DefList, ExternalLink } from '@/components/shared';
import { useCompanies } from '@/components/layout/company-context';
import { cn } from '@/lib/cn';

const STEPS = ['provider', 'mode', 'credentials', 'verify', 'capabilities', 'entitlements', 'creditRules', 'limits', 'disclosure', 'enable'] as const;
type Mode = 'LIVE' | 'MOCK' | 'MANUAL';

/**
 * The 10-step provider connection wizard. Steps 1–2 create the connection; every later step persists through
 * PATCH /providers/connections/:id so the wizard can be resumed. API keys are write-only: only the hint the API returns is shown.
 */
export function ConnectionWizard({ connectionId, onClose }: { connectionId: string | null; onClose: () => void }) {
  const { t, te } = useI18n();
  const uid = useId();
  const { companies } = useCompanies();
  const options = useApiQuery<ConnectionOptions>('/providers/connections/options');
  const existing = useApiQuery<Connection[]>(connectionId ? '/providers/connections' : null);
  const loaded = connectionId ? existing.data?.find((c) => c.id === connectionId) : undefined;

  const [conn, setConn] = useState<Connection | null>(null);
  const connection = conn ?? loaded ?? null;
  const [stepState, setStep] = useState<number | null>(null);
  const step = stepState ?? (connection ? Math.min(Math.max(connection.wizardStep, 3), 10) : 1);

  // Steps 1–2 (new connection)
  const [providerKey, setProviderKey] = useState('');
  const [mode, setMode] = useState<Mode | ''>('');
  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState('');
  const [companyId, setCompanyId] = useState('');
  // Step 3
  const [apiKey, setApiKey] = useState('');
  const [legacyHeader, setLegacyHeader] = useState(false);
  // Step 4
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  // Steps 6–9 (drafts; null = use the stored value)
  const [models, setModels] = useState<string[] | null>(null);
  const [downloadCredits, setDownloadCredits] = useState<string | null>(null);
  const [modelCredits, setModelCredits] = useState<Record<string, string> | null>(null);
  const [sourceStorage, setSourceStorage] = useState<boolean | null>(null);
  const [limitNotes, setLimitNotes] = useState<string | null>(null);
  const [disclosed, setDisclosed] = useState<boolean | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providerOption = options.data?.providers.find((p) => p.key === (connection?.provider.key ?? providerKey));
  const availableModes = (providerOption?.modes ?? []).filter((m) => m !== 'MOCK' || options.data?.mockAllowed);
  const effMode: Mode | '' = connection?.mode ?? (availableModes.includes(mode as Mode) ? mode : availableModes.length === 1 ? availableModes[0] : '');
  const allModels: ModelInfo[] = providerOption?.models ?? [];
  const storedModels = connection?.entitlements.enabledModels;
  const selectedModels = models ?? storedModels ?? allModels.map((m) => m.key);
  const storedDownload = typeof connection?.creditRules.download === 'object' ? connection.creditRules.download?.default : undefined;
  const dlCredits = downloadCredits ?? (storedDownload !== undefined ? String(storedDownload) : '');
  const mCredits = modelCredits ?? Object.fromEntries(Object.entries(connection?.creditRules.models ?? {}).map(([k, v]) => [k, String(v)]));
  const storage = sourceStorage ?? connection?.limits.sourceAssetStorage === true;
  const notes = limitNotes ?? (typeof connection?.limits.notes === 'string' ? connection.limits.notes : '');
  const isDisclosed = disclosed ?? connection?.disclosedToProvider ?? false;
  const supportsDownload = connection ? connection.capabilities?.download !== 'unsupported' : true;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(errorMessage(e, t('common.error'))); } finally { setBusy(false); }
  };
  const patch = async (body: Record<string, unknown>, next: number) => {
    if (!connection) return;
    const updated = await api.patch<Connection>(`/providers/connections/${connection.id}`, { ...body, wizardStep: next });
    setConn(updated);
    setStep(next);
  };
  const validInt = (v: string) => /^\d+$/.test(v);

  const next = () => run(async () => {
    switch (step) {
      case 1:
        if (!providerKey) throw new Error(t('integrations.chooseProviderError'));
        setStep(2);
        return;
      case 2: {
        if (!effMode) throw new Error(t('integrations.chooseModeError'));
        if (name.trim().length < 2) throw new Error(t('integrations.nameError'));
        const created = await api.post<Connection>('/providers/connections', { providerKey, name: name.trim(), mode: effMode, accountType: accountType.trim() || undefined, companyId: companyId || undefined });
        setConn(created);
        setStep(created.mode === 'LIVE' ? 3 : 4);
        return;
      }
      case 3:
        if (connection?.mode === 'LIVE') {
          if (apiKey) {
            if (apiKey.length < 8) throw new Error(t('integrations.apiKeyError'));
            const updated = await api.put<Connection>(`/providers/connections/${connection.id}/credentials`, { apiKey, legacyHeader });
            setApiKey('');
            setConn(updated);
          } else if (!connection.hasCredentials) throw new Error(t('integrations.apiKeyError'));
        }
        setStep(4);
        return;
      case 4:
        if (!connection?.lastVerifiedAt && !verifyMessage) throw new Error(t('integrations.verifyFirst'));
        setStep(5);
        return;
      case 5: await patch({}, 6); return;
      case 6: await patch({ entitlements: { ...(connection?.entitlements ?? {}), enabledModels: selectedModels } }, 7); return;
      case 7: {
        if (dlCredits !== '' && !validInt(dlCredits)) throw new Error(t('validation.integer'));
        const modelRules: Record<string, number> = {};
        for (const [k, v] of Object.entries(mCredits)) { if (v === '') continue; if (!validInt(v)) throw new Error(t('validation.integer')); modelRules[k] = Number(v); }
        const existingDownload = typeof connection?.creditRules.download === 'object' ? connection.creditRules.download : {};
        const download = dlCredits === '' ? existingDownload : { ...existingDownload, default: Number(dlCredits) };
        await patch({ creditRules: { download, models: modelRules } }, 8);
        return;
      }
      case 8: await patch({ limits: { ...(connection?.limits ?? {}), sourceAssetStorage: storage, notes: notes.trim() || undefined } }, 9); return;
      case 9:
        if (connection?.mode === 'LIVE' && !isDisclosed) throw new Error(t('integrations.disclosureError'));
        await patch({ disclosedToProvider: isDisclosed }, 10);
        return;
      default:
    }
  });

  const verify = () => run(async () => {
    if (!connection) return;
    const res = await api.post<{ connection: Connection; message: string; isMock: boolean }>(`/providers/connections/${connection.id}/verify`);
    setConn(res.connection);
    setVerifyMessage(res.message);
  });
  const enable = () => run(async () => {
    if (!connection) return;
    try {
      const updated = await api.post<Connection>(`/providers/connections/${connection.id}/enable`);
      setConn(updated);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NOT_VERIFIED') { setStep(4); throw new Error(t('integrations.verifyFirst')); }
      if (e instanceof ApiError && e.code === 'DISCLOSURE_REQUIRED') { setStep(9); throw new Error(t('integrations.disclosureError')); }
      throw e;
    }
  });

  const minStep = connection ? 3 : 1;
  const loading = options.isLoading || (connectionId !== null && !loaded && existing.isLoading);
  let body: ReactNode = null;

  if (!loading) {
    if (step === 1) {
      body = (
        <fieldset>
          <legend className="sr-only">{t('integrations.steps.provider')}</legend>
          <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t('integrations.steps.provider')}>
            {options.data?.providers.map((p) => (
              <button key={p.key} type="button" role="radio" aria-checked={providerKey === p.key} data-testid={`wizard-provider-${p.key}`} onClick={() => { setProviderKey(p.key); setMode(''); if (!name) setName(p.name); }}
                className={cn('flex flex-col rounded-xl border p-4 text-start transition-colors', providerKey === p.key ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-2')}>
                <span className="flex items-center justify-between gap-2 text-sm font-semibold text-fg">{p.name}{providerKey === p.key ? <Check aria-hidden className="size-4 text-accent-strong" /> : null}</span>
                <Badge tone={p.integrationType === 'API' ? 'accent' : 'info'} className="mt-1.5 self-start">{te('integrationType', p.integrationType)}</Badge>
                <span className="mt-2 line-clamp-5 text-xs leading-5 text-muted">{p.description}</span>
              </button>
            ))}
          </div>
          {providerOption?.docsUrl ? <p className="mt-3 text-[13px]"><ExternalLink href={providerOption.docsUrl}>{t('integrations.officialDocs')}</ExternalLink></p> : null}
        </fieldset>
      );
    } else if (step === 2) {
      body = (
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-2 text-[13px] font-medium text-fg">{t('integrations.mode')}</legend>
            <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t('integrations.mode')}>
              {(['LIVE', 'MOCK', 'MANUAL'] as Mode[]).map((m) => {
                const ok = availableModes.includes(m);
                return (
                  <button key={m} type="button" role="radio" aria-checked={effMode === m} disabled={!ok} data-testid={`wizard-mode-${m}`} onClick={() => setMode(m)}
                    className={cn('rounded-xl border p-4 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-50', effMode === m ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-2')}>
                    <span className="flex items-center gap-2 text-sm font-semibold text-fg">{te('connectionMode', m)}{m === 'MOCK' ? <MockBadge label={t('common.mock')} /> : null}</span>
                    <span className="mt-1.5 block text-xs leading-5 text-muted">{t(`integrations.modeHelp.${m}`)}</span>
                    {!ok ? <span className="mt-1.5 block text-xs font-medium text-warning">{m === 'MOCK' && providerOption?.modes.includes('MOCK') ? t('integrations.mockDisabled') : t('integrations.modeUnavailable')}</span> : null}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`${uid}-name`} label={t('integrations.connectionName')} required><Input id={`${uid}-name`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="wizard-name" /></Field>
            <Field id={`${uid}-acct`} label={t('integrations.accountType')} hint={t('integrations.accountTypeHint')}><Input id={`${uid}-acct`} value={accountType} maxLength={120} onChange={(e) => setAccountType(e.target.value)} /></Field>
            <Field id={`${uid}-co`} label={t('integrations.scopeCompany')} hint={t('integrations.scopeCompanyHint')} className="sm:col-span-2"><Select id={`${uid}-co`} value={companyId} onChange={(e) => setCompanyId(e.target.value)} placeholder={t('topbar.allCompanies')} options={companies.map((c) => ({ value: c.id, label: c.name }))} /></Field>
          </div>
        </div>
      );
    } else if (connection) {
      if (step === 3) {
        body = connection.mode !== 'LIVE' ? <Alert tone="info" title={t('integrations.noCredentialsTitle')}>{t(`integrations.noCredentials.${connection.mode}`)}</Alert> : (
          <div className="space-y-4">
            <Alert tone="info" title={t('integrations.credentialsSafetyTitle')}><span className="flex items-start gap-2"><KeyRound aria-hidden className="mt-1 size-4 shrink-0" />{t('integrations.credentialsSafety')}</span></Alert>
            {connection.hasCredentials ? <p className="text-sm text-fg">{t('integrations.storedKey')}: <span className="font-mono" dir="ltr" data-testid="credentials-hint">{connection.credentialsHint}</span></p> : null}
            <Field id={`${uid}-key`} label={connection.hasCredentials ? t('integrations.replaceKey') : t('integrations.apiKey')} required={!connection.hasCredentials} hint={t('integrations.apiKeyHint')}>
              <Input id={`${uid}-key`} type="password" autoComplete="new-password" spellCheck={false} value={apiKey} maxLength={500} onChange={(e) => setApiKey(e.target.value)} data-testid="wizard-api-key" />
            </Field>
            <div className="flex items-start gap-2.5"><Checkbox id={`${uid}-legacy`} checked={legacyHeader} onCheckedChange={setLegacyHeader} /><label htmlFor={`${uid}-legacy`} className="text-sm leading-5 text-fg">{t('integrations.legacyHeader')}<span className="block text-xs text-muted">{t('integrations.legacyHeaderHint')}</span></label></div>
          </div>
        );
      } else if (step === 4) {
        body = (
          <div className="space-y-4">
            <p className="text-sm leading-6 text-fg/90">{t(`integrations.verifyBody.${connection.mode}`)}</p>
            <div className="flex flex-wrap items-center gap-3"><Button onClick={verify} loading={busy} data-testid="wizard-verify"><ShieldCheck aria-hidden className="size-4" />{t('integrations.verifyNow')}</Button><StatusBadge status={connection.status} label={te('connectionStatus', connection.status)} /></div>
            {verifyMessage ? <Alert tone={['CONNECTED', 'MANUAL_WORKFLOW'].includes(connection.status) ? 'success' : 'warning'} role="status">{verifyMessage}</Alert> : null}
            {connection.lastError ? <Alert tone="danger">{connection.lastError}</Alert> : null}
          </div>
        );
      } else if (step === 5) {
        body = <div className="space-y-3"><p className="text-sm leading-6 text-muted">{t('integrations.capabilitiesBody')}</p><CapabilityList capabilities={connection.capabilities} /></div>;
      } else if (step === 6) {
        body = allModels.length === 0 ? <Alert tone="info">{t('integrations.noModels')}</Alert> : (
          <fieldset>
            <legend className="mb-2 text-sm leading-6 text-muted">{t('integrations.entitlementsBody')}</legend>
            <ul className="grid gap-2 sm:grid-cols-2">
              {allModels.map((m) => (
                <li key={m.key} className="flex items-start gap-2.5 rounded-xl border border-line p-3">
                  <Checkbox id={`${uid}-m-${m.key}`} checked={selectedModels.includes(m.key)} onCheckedChange={(c) => setModels(c ? [...selectedModels, m.key] : selectedModels.filter((k) => k !== m.key))} />
                  <label htmlFor={`${uid}-m-${m.key}`} className="min-w-0 text-sm text-fg">{m.name} <Badge>{te('generationType', m.type)}</Badge>{!m.docsVerified ? <Badge tone="warning" className="ms-1">{t('integrations.unverified')}</Badge> : null}<span className="block text-xs leading-5 text-muted">{m.description}</span></label>
                </li>
              ))}
            </ul>
          </fieldset>
        );
      } else if (step === 7) {
        body = (
          <div className="space-y-4">
            <Alert tone="info">{t('integrations.creditRulesBody')}</Alert>
            {supportsDownload ? <Field id={`${uid}-dl`} label={t('integrations.downloadCredits')} hint={t('integrations.downloadCreditsHint')} className="max-w-xs"><Input id={`${uid}-dl`} inputMode="numeric" value={dlCredits} onChange={(e) => setDownloadCredits(e.target.value)} data-testid="wizard-download-credits" /></Field> : null}
            {allModels.filter((m) => selectedModels.includes(m.key)).length ? (
              <fieldset><legend className="mb-2 text-[13px] font-medium text-fg">{t('integrations.modelCredits')}</legend>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {allModels.filter((m) => selectedModels.includes(m.key)).map((m) => (
                    <li key={m.key}><Field id={`${uid}-mc-${m.key}`} label={m.name} hint={t('integrations.defaultCredits', { n: m.defaultCredits })}><Input id={`${uid}-mc-${m.key}`} inputMode="numeric" placeholder={String(m.defaultCredits)} value={mCredits[m.key] ?? ''} onChange={(e) => setModelCredits({ ...mCredits, [m.key]: e.target.value })} /></Field></li>
                  ))}
                </ul>
              </fieldset>
            ) : null}
          </div>
        );
      } else if (step === 8) {
        body = (
          <div className="space-y-4">
            <p className="text-sm leading-6 text-muted">{t('integrations.limitsBody')}</p>
            <div className="flex items-start gap-3 rounded-xl border border-line p-3"><Switch id={`${uid}-storage`} checked={storage} onCheckedChange={setSourceStorage} /><label htmlFor={`${uid}-storage`} className="text-sm leading-5 text-fg">{t('integrations.sourceStorage')}<span className="block text-xs leading-5 text-muted">{t('integrations.sourceStorageHint')}</span></label></div>
            <Field id={`${uid}-notes`} label={t('integrations.limitNotes')} hint={t('integrations.limitNotesHint')}><Textarea id={`${uid}-notes`} rows={3} maxLength={1000} value={notes} onChange={(e) => setLimitNotes(e.target.value)} /></Field>
          </div>
        );
      } else if (step === 9) {
        body = (
          <div className="space-y-4">
            <Alert tone={connection.mode === 'LIVE' ? 'warning' : 'info'} title={t('integrations.disclosureTitle')}>{t(connection.mode === 'LIVE' ? 'integrations.disclosureBodyLive' : 'integrations.disclosureBodyOther')}</Alert>
            <div className="flex items-start gap-2.5"><Checkbox id={`${uid}-disc`} checked={isDisclosed} onCheckedChange={setDisclosed} /><label htmlFor={`${uid}-disc`} className="text-sm leading-6 text-fg" data-testid="wizard-disclosure-label">{t('integrations.disclosureConfirm')}</label></div>
          </div>
        );
      } else {
        body = (
          <div className="space-y-4" data-testid="wizard-summary">
            <DefList items={[
              { label: t('common.provider'), value: connection.provider.name },
              { label: t('integrations.mode'), value: <span className="inline-flex items-center gap-2">{te('connectionMode', connection.mode)}{connection.mode === 'MOCK' ? <MockBadge label={t('common.mock')} /> : null}</span> },
              { label: t('common.status'), value: <StatusBadge status={connection.status} label={te('connectionStatus', connection.status)} /> },
              { label: t('integrations.credentials'), value: connection.mode !== 'LIVE' ? t('integrations.notRequired') : connection.credentialsHint ?? t('integrations.notSet') },
              { label: t('integrations.enabledModels'), value: allModels.length ? `${(connection.entitlements.enabledModels ?? allModels.map((m) => m.key)).length} / ${allModels.length}` : '—' },
              { label: t('integrations.disclosure'), value: connection.mode === 'LIVE' ? (connection.disclosedToProvider ? t('integrations.disclosed') : t('integrations.notDisclosed')) : t('integrations.notRequired') },
            ]} />
            {connection.mode === 'MOCK' ? <Alert tone="mock" title={t('demo.mockTitle')}>{t('integrations.mockEnableNote')}</Alert> : null}
            {connection.enabled ? <Alert tone="success" role="status" title={t('integrations.enabledTitle')}>{t('integrations.enabledBody')}</Alert> : <Button onClick={enable} loading={busy} size="lg" data-testid="wizard-enable">{t('integrations.enableConnection')}</Button>}
          </div>
        );
      }
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} size="xl" testId="connection-wizard" title={connection ? t('integrations.wizardTitleFor', { name: connection.name }) : t('integrations.wizardTitle')} description={t('integrations.stepOf', { n: step, total: STEPS.length })}
      footer={
        <>
          <Button variant="outline" onClick={() => { setError(null); setStep(Math.max(minStep, step - 1)); }} disabled={busy || step <= minStep} data-testid="wizard-back"><ChevronLeft aria-hidden className="rtl-flip size-4" />{t('common.back')}</Button>
          {step < 10 ? <Button onClick={next} loading={busy} data-testid="wizard-next">{step === 2 ? t('integrations.createConnection') : t('common.next')}<ChevronRight aria-hidden className="rtl-flip size-4" /></Button> : <Button onClick={onClose} variant={connection?.enabled ? 'primary' : 'outline'} data-testid="wizard-done">{t('common.done')}</Button>}
        </>
      }
    >
      <ol className="mb-5 flex gap-1.5 relative overflow-x-auto pb-1" aria-label={t('integrations.wizardProgress')} data-testid="wizard-steps">
        {STEPS.map((s, i) => {
          const n = i + 1;
          const done = connection ? n < Math.max(step, Math.min(connection.wizardStep, 10)) && n !== step : n < step;
          const reachable = connection ? n >= 3 && n <= Math.max(connection.wizardStep, step) : n < step;
          return (
            <li key={s} className="min-w-0 flex-1 basis-20">
              <button type="button" disabled={!reachable || busy} aria-current={n === step ? 'step' : undefined} onClick={() => { setError(null); setStep(n); }} data-testid={`wizard-step-${n}`}
                className={cn('flex w-full min-w-20 flex-col gap-1 rounded-lg border-t-[3px] px-1.5 pt-2 pb-1 text-start disabled:cursor-default', n === step ? 'border-accent' : done ? 'border-accent/50' : 'border-line-strong')}>
                <span className={cn('grid size-5 place-items-center rounded-full text-[11px] font-semibold', n === step ? 'bg-accent-strong text-white dark:text-[#04211d]' : done ? 'bg-accent-soft text-accent-strong' : 'bg-surface-2 text-muted')}>{done ? <Check aria-hidden className="size-3" /> : n}</span>
                <span className={cn('text-[11px] leading-4', n === step ? 'font-semibold text-fg' : 'text-muted')}>{t(`integrations.steps.${s}`)}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <h3 className="mb-3 text-[15px] font-semibold text-fg" data-testid="wizard-step-title">{t(`integrations.stepTitles.${STEPS[step - 1]}`)}</h3>
      {error ? <Alert tone="danger" className="mb-4">{error}</Alert> : null}
      {loading ? <SkeletonRows rows={4} /> : body}
    </Dialog>
  );
}
