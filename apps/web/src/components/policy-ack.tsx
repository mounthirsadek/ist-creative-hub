'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { api, ApiError, errorMessage } from '@/lib/api';
import type { PolicyRef, ProviderCatalogueItem } from '@/lib/types';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/toggle';
import { Alert } from '@/components/ui/feedback';
import { useI18n } from '@/i18n';

interface PolicyAckValue {
  /** Runs `fn`; when the API answers 428 POLICY_ACK_REQUIRED, asks the user to acknowledge the pending policies and retries once. */
  withPolicyAck: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Opens the acknowledgement dialog for known pending policies. Resolves true when acknowledged. */
  requestAck: (policies: PolicyRef[], providerName?: string) => Promise<boolean>;
}

const Ctx = createContext<PolicyAckValue | null>(null);

export class PolicyDeclinedError extends Error {
  constructor() {
    super('Policy acknowledgement declined');
    this.name = 'PolicyDeclinedError';
  }
}

interface Pending { policies: PolicyRef[]; providerName?: string; resolve: (ok: boolean) => void }

export function PolicyAckProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const requestAck = useCallback((policies: PolicyRef[], providerName?: string) => {
    return new Promise<boolean>((resolve) => {
      const p = { policies, providerName, resolve };
      pendingRef.current = p;
      setAgreed(false);
      setError(null);
      setPending(p);
    });
  }, []);

  const finish = useCallback((ok: boolean) => {
    pendingRef.current?.resolve(ok);
    pendingRef.current = null;
    setPending(null);
  }, []);

  const withPolicyAck = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 428 || err.code !== 'POLICY_ACK_REQUIRED') throw err;
        const details = (err.details ?? {}) as { providerKey?: string; policies?: PolicyRef[] };
        let policies = details.policies ?? [];
        let providerName: string | undefined;
        // The 428 payload carries id/title/version; the full text comes from the provider catalogue.
        try {
          const catalogue = await api.get<ProviderCatalogueItem[]>('/providers');
          const provider = catalogue.find((p) => p.key === details.providerKey);
          providerName = provider?.name;
          policies = policies.map((p) => ({ ...p, content: provider?.pendingPolicies.find((x) => x.id === p.id)?.content ?? p.content }));
        } catch {
          /* show titles only */
        }
        if (!policies.length) throw err;
        const ok = await requestAck(policies, providerName);
        if (!ok) throw new PolicyDeclinedError();
        return fn();
      }
    },
    [requestAck],
  );

  const accept = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      for (const p of pending.policies) await api.post(`/providers/policies/${p.id}/acknowledge`);
      void qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && ((q.queryKey[0] as string).startsWith('/providers') || (q.queryKey[0] as string).startsWith('/resources')) });
      finish(true);
    } catch (e) {
      setError(errorMessage(e, t('common.error')));
    } finally {
      setBusy(false);
    }
  };

  const value = useMemo(() => ({ withPolicyAck, requestAck }), [withPolicyAck, requestAck]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <Dialog
        open={pending !== null}
        onOpenChange={(o) => { if (!o) finish(false); }}
        locked={busy}
        size="lg"
        testId="policy-dialog"
        title={<span className="flex items-center gap-2"><ShieldCheck aria-hidden className="size-5 text-accent-strong" />{t('policy.title')}</span>}
        description={pending?.providerName ? t('policy.descriptionFor', { provider: pending.providerName }) : t('policy.description')}
        footer={
          <>
            <Button variant="outline" onClick={() => finish(false)} disabled={busy}>{t('common.cancel')}</Button>
            <Button onClick={accept} disabled={!agreed} loading={busy} data-testid="policy-accept">{t('policy.accept')}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {pending?.policies.map((p) => (
            <section key={p.id} className="rounded-xl border border-line bg-surface-2/50 p-4">
              <h3 className="text-sm font-semibold text-fg">{p.title} <span className="font-normal text-muted">· v{p.version}</span></h3>
              {p.content ? <p className="mt-2 text-sm leading-6 whitespace-pre-line text-fg/90">{p.content}</p> : null}
            </section>
          ))}
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <div className="flex items-start gap-3">
            <Checkbox id="policy-agree" checked={agreed} onCheckedChange={setAgreed} />
            <label htmlFor="policy-agree" className="text-sm leading-6 text-fg">{t('policy.agree')}</label>
          </div>
        </div>
      </Dialog>
    </Ctx.Provider>
  );
}

export function usePolicyAck(): PolicyAckValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('usePolicyAck must be used inside <PolicyAckProvider>');
  return ctx;
}
