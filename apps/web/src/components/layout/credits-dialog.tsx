'use client';

import { z } from 'zod';
import { Dialog } from '@/components/ui/dialog';
import { AutoForm } from '@/components/ui/auto-form';
import { Alert, ProgressBar, SkeletonRows } from '@/components/ui/feedback';
import { useI18n } from '@/i18n';
import { useApiQuery, useApiMutation } from '@/lib/query';
import { api } from '@/lib/api';
import type { CreditSummary } from '@/lib/types';
import { formatNumber } from '@/lib/format';
import { num, req } from '@/lib/zod';

const schema = z.object({ amount: num({ min: 1, max: 1_000_000, int: true }), justification: req(500).min(5, 'validation.tooShort'), validDays: num({ min: 1, max: 365, int: true }) });

/** "My credits": the allocation chain that limits the signed-in user + a request for additional credits (goes to approval). */
export function CreditsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, te, locale } = useI18n();
  const { data, isLoading } = useApiQuery<CreditSummary>(open ? '/credits/me' : null);
  const request = useApiMutation((v: z.output<typeof schema>) => api.post('/credits/requests', v), { invalidate: ['/approvals', '/dashboard'], successMessage: t('credits.requestSubmitted'), toastError: false, onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('credits.myCredits')} description={t('credits.myCreditsHint')} size="lg" testId="credits-dialog">
      {isLoading || !data ? (
        <SkeletonRows rows={3} />
      ) : (
        <div className="space-y-5">
          {!data.hasAllocation ? <Alert tone="warning">{t('credits.noAllocation')}</Alert> : null}
          <div className="rounded-xl bg-accent-soft p-4">
            <p className="text-[13px] text-fg/80">{t('credits.effectiveAvailable')}</p>
            <p className="tabular text-3xl font-semibold tracking-tight text-fg" data-testid="credits-effective">{formatNumber(data.effectiveAvailable, locale)}</p>
            <p className="mt-1 text-xs text-fg/70">{t('credits.effectiveHint')}</p>
          </div>
          <ul className="space-y-3">
            {data.levels.map((l) => (
              <li key={l.accountId} className="rounded-xl border border-line p-3">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium text-fg">{te('ownerType', l.level)}</span>
                  <span className="tabular text-muted">{formatNumber(l.available, locale)} / {formatNumber(l.balance, locale)}</span>
                </div>
                <ProgressBar className="mt-2" value={l.available} max={Math.max(l.balance, 1)} label={te('ownerType', l.level)} />
                <p className="mt-1.5 text-xs text-muted">{t('credits.usedThisMonth', { n: formatNumber(l.usedThisMonth, locale) })}{l.reserved ? ` · ${t('credits.reservedN', { n: formatNumber(l.reserved, locale) })}` : ''}</p>
              </li>
            ))}
          </ul>
          <section aria-labelledby="credit-request-h" className="border-t border-line pt-4">
            <h3 id="credit-request-h" className="mb-3 text-sm font-semibold text-fg">{t('credits.requestMore')}</h3>
            <AutoForm
              schema={schema}
              testId="credit-request-form"
              defaultValues={{ amount: '', justification: '', validDays: '30' }}
              fields={[
                { name: 'amount', label: t('credits.amount'), type: 'number', required: true, min: 1 },
                { name: 'validDays', label: t('credits.validDays'), type: 'number', required: true, min: 1, max: 365 },
                { name: 'justification', label: t('common.justification'), type: 'textarea', required: true, span: 2 },
              ]}
              submitLabel={t('credits.submitRequest')}
              onSubmit={(v) => request.mutateAsync(v)}
            />
          </section>
        </div>
      )}
    </Dialog>
  );
}
