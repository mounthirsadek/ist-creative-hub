import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Inbox, Info, XCircle, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('skeleton rounded-md', className)} />;
}

export function SkeletonRows({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={cn('flex flex-col gap-3', className)}>
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className }: { icon?: LucideIcon; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div data-testid="empty-state" className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <span className="grid size-12 place-items-center rounded-2xl bg-surface-2 text-muted">
        <Icon aria-hidden className="size-6" />
      </span>
      <h3 className="mt-4 text-[15px] leading-6 font-semibold text-fg">{title}</h3>
      {description ? <p className="mt-1 max-w-md text-sm leading-6 text-muted">{description}</p> : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export type AlertTone = 'info' | 'success' | 'warning' | 'danger' | 'mock';
const ALERT: Record<AlertTone, { cls: string; icon: LucideIcon }> = {
  info: { cls: 'border-info/25 bg-info-soft text-info', icon: Info },
  success: { cls: 'border-success/25 bg-success-soft text-success', icon: CheckCircle2 },
  warning: { cls: 'border-warning/30 bg-warning-soft text-warning', icon: AlertTriangle },
  danger: { cls: 'border-danger/30 bg-danger-soft text-danger', icon: XCircle },
  mock: { cls: 'border-mock/30 bg-mock-soft text-mock', icon: Info },
};

export function Alert({ tone = 'info', title, children, action, className, role }: { tone?: AlertTone; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string; role?: 'alert' | 'status' | 'note' }) {
  const { cls, icon: Icon } = ALERT[tone];
  return (
    <div role={role ?? (tone === 'danger' ? 'alert' : 'note')} className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 text-sm leading-6', cls, className)}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className="break-words text-fg/90">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, message, onRetry, retryLabel }: { title: string; message?: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
        <AlertTriangle aria-hidden className="size-6" />
      </span>
      <h3 className="mt-4 text-[15px] leading-6 font-semibold text-fg">{title}</h3>
      {message ? <p className="mt-1 max-w-md text-sm leading-6 break-words text-muted">{message}</p> : null}
      {onRetry ? (
        <button type="button" onClick={onRetry} className="mt-5 inline-flex h-10 items-center rounded-lg border border-line-strong bg-surface px-4 text-sm font-medium text-fg hover:bg-surface-2">
          {retryLabel ?? 'Retry'}
        </button>
      ) : null}
    </div>
  );
}

export function ProgressBar({ value, max = 100, tone = 'accent', label, className, indeterminate }: { value: number; max?: number; tone?: 'accent' | 'warning' | 'danger' | 'success'; label: string; className?: string; indeterminate?: boolean }) {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));
  const fill = { accent: 'bg-accent', warning: 'bg-[#d97706]', danger: 'bg-[#dc2626]', success: 'bg-[#16a34a]' }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={indeterminate ? undefined : Math.round(pct)} className={cn('relative h-2 w-full overflow-hidden rounded-full bg-surface-3', className)}>
      {indeterminate ? <div className={cn('absolute inset-y-0 w-2/5 rounded-full motion-safe:animate-[indeterminate_1.2s_ease-in-out_infinite]', fill)} /> : <div className={cn('h-full rounded-full transition-[width] duration-300', fill)} style={{ width: `${pct}%` }} />}
    </div>
  );
}
