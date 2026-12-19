'use client';

import { useI18n } from '@/i18n';
import type { CapabilityState } from '@/lib/types';
import { StatusBadge } from '@/components/ui/badge';
import { humanize } from '@/lib/format';

/** The 18 capabilities every provider adapter declares (supported / manual / unsupported). */
export const CAPABILITY_KEYS = ['verifyConnection', 'authentication', 'search', 'resourceDetails', 'previews', 'download', 'aiImage', 'aiVideo', 'upscale', 'removeBackground', 'imageExpand', 'imageEdit', 'promptEnhance', 'creditBalance', 'usageTracking', 'licenseInfo', 'webhooks', 'cancellation'];

export function CapabilityCell({ state }: { state: CapabilityState | undefined }) {
  const { t } = useI18n();
  const s = state ?? 'unsupported';
  return <StatusBadge status={s} label={t(`providers.capabilityState.${s}`)} />;
}

export function CapabilityList({ capabilities }: { capabilities: Record<string, CapabilityState> | null | undefined }) {
  const { t } = useI18n();
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="capability-list">
      {CAPABILITY_KEYS.map((k) => (
        <div key={k} className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-sm">
          <dt className="text-fg">{t(`providers.capabilities.${k}`, undefined, humanize(k))}</dt>
          <dd><CapabilityCell state={capabilities?.[k]} /></dd>
        </div>
      ))}
    </dl>
  );
}
