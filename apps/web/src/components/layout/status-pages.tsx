'use client';

import Link from 'next/link';
import { FileQuestion, ShieldX } from 'lucide-react';
import { useI18n } from '@/i18n';
import { buttonClass } from '@/components/ui/button';

export function Forbidden() {
  const { t } = useI18n();
  return (
    <div data-testid="forbidden-page" className="grid min-h-[60dvh] place-items-center px-6 py-16 text-center">
      <div>
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-danger-soft text-danger"><ShieldX aria-hidden className="size-7" /></span>
        <p className="tabular mt-5 text-sm font-semibold tracking-widest text-muted">403</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg">{t('errors.forbiddenTitle')}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">{t('errors.forbiddenBody')}</p>
        <Link href="/dashboard" className={buttonClass('primary', 'md', 'mt-6')}>{t('errors.backToDashboard')}</Link>
      </div>
    </div>
  );
}

export function NotFound() {
  const { t } = useI18n();
  return (
    <div data-testid="not-found-page" className="grid min-h-[60dvh] place-items-center px-6 py-16 text-center">
      <div>
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-surface-2 text-muted"><FileQuestion aria-hidden className="size-7" /></span>
        <p className="tabular mt-5 text-sm font-semibold tracking-widest text-muted">404</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg">{t('errors.notFoundTitle')}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">{t('errors.notFoundBody')}</p>
        <Link href="/dashboard" className={buttonClass('primary', 'md', 'mt-6')}>{t('errors.backToDashboard')}</Link>
      </div>
    </div>
  );
}

export function Splash() {
  const { t } = useI18n();
  return (
    <div role="status" aria-live="polite" className="grid min-h-dvh place-items-center bg-bg">
      <div className="flex flex-col items-center gap-4">
        <svg viewBox="0 0 32 32" aria-hidden className="size-12 motion-safe:animate-pulse">
          <rect width="32" height="32" rx="9" fill="#12394a" />
          <path d="M9 21.5 16 8l7 13.5" fill="none" stroke="#5eead4" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="16" cy="20.5" r="2.4" fill="#fff" />
        </svg>
        <p className="text-sm text-muted">{t('common.loading')}</p>
      </div>
    </div>
  );
}
