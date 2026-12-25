'use client';

import { z } from 'zod';
import { Dialog } from '@/components/ui/dialog';
import { AutoForm } from '@/components/ui/auto-form';
import { Alert, SkeletonRows } from '@/components/ui/feedback';
import { useI18n } from '@/i18n';
import { useApiQuery, useApiMutation } from '@/lib/query';
import { api } from '@/lib/api';
import type { CreditSummary } from '@/lib/types';
import { formatNumber } from '@/lib/format';
import { num, req } from '@/lib/zod';

const schema = z.object({ amount: num({ min: 1, max: 1_000_000, int: true }), justification: req(500).min(5, 'validation.tooShort') });

/** "My credits": the balance on the signed-in user's account + a request for additional credits (goes to approval). */
export function CreditsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, locale } = useI18n();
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
            <p className="text-[13px] text-fg/80">{t('credits.available')}</p>
            <p className="tabular text-3xl font-semibold tracking-tight text-fg" data-testid="credits-effective">{formatNumber(data.available, locale)}</p>
            <p className="mt-1 text-xs text-fg/70">{t('credits.usedThisMonth', { n: formatNumber(data.usedThisMonth, locale) })}{data.reserved ? ` · ${t('credits.reservedN', { n: formatNumber(data.reserved, locale) })}` : ''}{data.monthlyCredits ? ` · ${t('credits.monthlyN', { n: formatNumber(data.monthlyCredits, locale) })}` : ''}</p>
          </div>
          <section aria-labelledby="credit-request-h" className="border-t border-line pt-4">
            <h3 id="credit-request-h" className="mb-3 text-sm font-semibold text-fg">{t('credits.requestMore')}</h3>
            <AutoForm
              schema={schema}
              testId="credit-request-form"
              defaultValues={{ amount: '', justification: '' }}
              fields={[
                { name: 'amount', label: t('credits.amount'), type: 'number', required: true, min: 1, span: 2 },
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
