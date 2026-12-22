'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, Download, ExternalLink as ExternalIcon } from 'lucide-react';
import { api, ApiError, errorMessage, newIdempotencyKey } from '@/lib/api';
import type { DownloadInstructions, DownloadResult } from '@/lib/types';
import { usePolicyAck, PolicyDeclinedError } from '@/components/policy-ack';
import { useInvalidate } from '@/lib/query';
import { useI18n } from '@/i18n';
import { Alert } from '@/components/ui/feedback';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { buttonClass } from '@/components/ui/button';
import { isSafeHttpUrl } from '@/components/shared';

/** Starts the file without a second click. The link stays on screen in case the browser blocks it. */
function startFile(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.click();
}

export interface DownloadBody {
  providerKey: string;
  resourceId?: string;
  resourceUrl?: string;
  resourceType?: string;
  fileFormat?: string;
  projectId?: string;
  justification?: string;
}

/**
 * Submits a download request. One Idempotency-Key per user intent: it is reused for the policy-acknowledgement retry
 * and the duplicate confirmation, and renewed only when the request body changes.
 */
export function useDownloadRequest() {
  const { withPolicyAck } = usePolicyAck();
  const invalidate = useInvalidate();
  const { t } = useI18n();
  const intent = useRef<{ sig: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [result, setResult] = useState<DownloadResult | null>(null);
  const [duplicate, setDuplicate] = useState<DownloadBody | null>(null);

  const run = useCallback(
    async (body: DownloadBody, confirmDuplicate = false) => {
      const sig = JSON.stringify(body);
      if (intent.current?.sig !== sig) intent.current = { sig, key: newIdempotencyKey() };
      const key = confirmDuplicate ? `${intent.current.key}-c` : intent.current.key;
      setBusy(true);
      setError(null);
      try {
        const res = await withPolicyAck(() => api.post<DownloadResult>('/downloads', confirmDuplicate ? { ...body, confirmDuplicate: true } : body, { idempotencyKey: key }));
        setResult(res);
        if (res.ticket && isSafeHttpUrl(res.ticket.url)) startFile(res.ticket.url);
        setDuplicate(null);
        intent.current = null;
        invalidate('/downloads', '/credits', '/dashboard', '/approvals', '/notifications', '/resources/recent');
        return res;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'DUPLICATE_REQUEST') { setDuplicate(body); return null; }
        setErrorCode(err instanceof ApiError ? err.code : null);
        if (!(err instanceof PolicyDeclinedError)) setError(errorMessage(err, t('common.error')));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [withPolicyAck, invalidate, t],
  );

  const reset = useCallback(() => { setResult(null); setError(null); setDuplicate(null); intent.current = null; }, []);
  const duplicateDialog = (
    <ConfirmDialog
      open={duplicate !== null}
      onOpenChange={(o) => { if (!o) setDuplicate(null); }}
      title={t('downloads.duplicateTitle')}
      description={t('downloads.duplicateBody')}
      confirmLabel={t('downloads.duplicateConfirm')}
      loading={busy}
      onConfirm={() => { if (duplicate) void run(duplicate, true); }}
    />
  );
  return { submit: run, busy, error, errorCode, result, reset, duplicateDialog };
}

export function ManualInstructions({ instructions }: { instructions: DownloadInstructions }) {
  const { t } = useI18n();
  return (
    <div className="rounded-xl border border-line bg-surface-2/50 p-4" data-testid="manual-instructions">
      <h3 className="text-sm font-semibold text-fg">{t('downloads.manualTitle')}</h3>
      <ol className="mt-2 list-decimal space-y-1.5 ps-5 text-sm leading-6 text-fg/90">
        {instructions.steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      {instructions.canProceed && isSafeHttpUrl(instructions.officialUrl) ? (
        <a href={instructions.officialUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('outline', 'sm', 'mt-3')}>
          {t('downloads.openOfficial')}<ExternalIcon aria-hidden className="size-3.5" /><span className="sr-only">{t('common.opensNewTab')}</span>
        </a>
      ) : null}
    </div>
  );
}

/** Honest outcome of a download request: file ready, waiting for approval, or manual steps. */
export function DownloadOutcome({ result }: { result: DownloadResult }) {
  const { t, te } = useI18n();
  const { request, ticket, instructions } = result;
  const pending = request.status === 'PENDING_APPROVAL';
  return (
    <div className="space-y-3" data-testid="download-outcome" data-status={request.status}>
      {ticket && isSafeHttpUrl(ticket.url) ? (
        <Alert tone="success" title={t('downloads.readyTitle')} role="status">
          <p>{t('downloads.readyBody')}</p>
          <a href={ticket.url} target="_blank" rel="noopener noreferrer" className={buttonClass('primary', 'sm', 'mt-2')} data-testid="download-file-link">
            <Download aria-hidden className="size-4" />{ticket.fileName ?? t('downloads.downloadFile')}<span className="sr-only">{t('common.opensNewTab')}</span>
          </a>
        </Alert>
      ) : pending ? (
        <Alert tone="warning" title={t('downloads.pendingTitle')} role="status"><p className="flex items-start gap-2"><Clock aria-hidden className="mt-1 size-4 shrink-0" />{t('downloads.pendingBody')}</p></Alert>
      ) : instructions ? null : (
        <Alert tone={request.status === 'FAILED' ? 'danger' : 'info'} title={te('downloadStatus', request.status)} role="status">
          {request.failureReason ?? <span className="inline-flex items-center gap-1.5"><CheckCircle2 aria-hidden className="size-4" />{t('downloads.recorded')}</span>}
        </Alert>
      )}
      {instructions ? <ManualInstructions instructions={instructions} /> : null}
      <p className="text-[13px] text-muted">
        {t('downloads.estimatedCost', { n: request.actualCredits ?? request.estimatedCredits })}{request.actualCredits === null ? ` (${t('common.estimated')})` : ''} · <Link href={`/downloads?id=${request.id}`} className="font-medium text-accent-strong hover:underline">{t('downloads.viewInHistory')}</Link>
      </p>
    </div>
  );
}
