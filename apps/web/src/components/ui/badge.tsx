import type { ReactNode } from 'react';
import { FlaskConical } from 'lucide-react';
import { cn } from '@/lib/cn';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'mock';

const TONES: Record<Tone, string> = {
  neutral: 'bg-neutral-soft text-neutral',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
  accent: 'bg-accent-soft text-accent-strong',
  mock: 'bg-mock-soft text-mock',
};

export function Badge({ tone = 'neutral', className, children, dot, ...rest }: { tone?: Tone; className?: string; children: ReactNode; dot?: boolean } & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs leading-5 font-medium whitespace-nowrap', TONES[tone], className)} {...rest}>
      {dot ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  ACTIVE: 'success', COMPLETED: 'success', APPROVED: 'success', CONNECTED: 'success', PAID: 'success', CLEAN: 'success', SUCCESS: 'success', ok: 'success', supported: 'success', ENABLED: 'success',
  PENDING: 'warning', PENDING_APPROVAL: 'warning', AWAITING_EMPLOYEE: 'warning', ON_HOLD: 'warning', TRIAL: 'warning', RATE_LIMITED: 'warning', CONFIGURATION_REQUIRED: 'warning', INVITED: 'warning', SUSPENDED: 'warning', degraded: 'warning', warning: 'warning', manual: 'info', SKIPPED: 'neutral',
  PROCESSING: 'info', QUEUED: 'info', SUBMITTED: 'info', PLANNING: 'info', MANUAL_WORKFLOW: 'info', NOT_REQUIRED: 'neutral', info: 'info', MANUAL: 'info', LIVE: 'accent',
  FAILED: 'danger', REJECTED: 'danger', OVERDUE: 'danger', INVALID_CREDENTIALS: 'danger', INSUFFICIENT_PERMISSIONS: 'danger', EXPIRED: 'danger', DISCONNECTED: 'danger', INFECTED: 'danger', FAILURE: 'danger', DENIED: 'danger', ERROR: 'danger', error: 'danger', DEACTIVATED: 'danger',
  CANCELLED: 'neutral', ARCHIVED: 'neutral', unsupported: 'neutral', DISABLED: 'neutral', MOCK: 'mock',
};

export function statusTone(status: string | null | undefined): Tone {
  return (status && STATUS_TONE[status]) || 'neutral';
}

/** Status pill: colour is never the only signal — the (translated) status text is always shown. */
export function StatusBadge({ status, label, className }: { status: string | null | undefined; label: string; className?: string }) {
  return (
    <Badge tone={statusTone(status)} dot className={className} data-status={status ?? ''}>
      {label}
    </Badge>
  );
}

/** Mandatory marker for anything produced by a provider connected in MOCK mode. */
export function MockBadge({ label, className }: { label: string; className?: string }) {
  return (
    <span data-testid="mock-badge" className={cn('inline-flex items-center gap-1 rounded-full border border-mock/30 bg-mock-soft px-2 py-0.5 text-[11px] leading-5 font-semibold tracking-wide whitespace-nowrap text-mock uppercase', className)}>
      <FlaskConical aria-hidden className="size-3" />
      {label}
    </span>
  );
}
