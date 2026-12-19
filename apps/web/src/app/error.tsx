'use client';

import { useEffect } from 'react';
import { ErrorState } from '@/components/ui/feedback';
import { useI18n } from '@/i18n';

/** Route-level error boundary. Never renders raw error text from the server; shows the digest for support. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="grid min-h-[60dvh] place-items-center" data-testid="error-boundary">
      <ErrorState title={t('errors.unexpectedTitle')} message={`${t('errors.unexpectedBody')}${error.digest ? ` (${error.digest})` : ''}`} onRetry={reset} retryLabel={t('common.retry')} />
    </div>
  );
}
