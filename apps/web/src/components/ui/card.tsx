import type { HTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('rounded-[var(--radius-card)] border border-line bg-surface shadow-card', className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, description, action, className }: { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-4 pb-3', className)}>
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] leading-6 font-semibold text-fg">{title}</h2>
        {description ? <p className="mt-0.5 text-[13px] leading-5 text-muted">{description}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div> : null}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('px-5 pb-5', className)}>{children}</div>;
}

export interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: 'default' | 'accent' | 'warning' | 'danger';
  loading?: boolean;
  testId?: string;
}

const ICON_TONE = { default: 'bg-surface-2 text-fg', accent: 'bg-accent-soft text-accent-strong', warning: 'bg-warning-soft text-warning', danger: 'bg-danger-soft text-danger' };

/** Headline number tile. */
export function StatCard({ label, value, hint, icon: Icon, tone = 'default', loading, testId }: StatCardProps) {
  return (
    <Card className="flex min-w-0 items-start gap-3 p-4" data-testid={testId}>
      {Icon ? (
        <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', ICON_TONE[tone])}>
          <Icon aria-hidden className="size-5" />
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-5 text-muted">{label}</p>
        {loading ? <div className="skeleton mt-1.5 h-7 w-24 rounded-md" /> : <p className="tabular mt-0.5 text-2xl leading-8 font-semibold tracking-tight break-words text-fg">{value}</p>}
        {hint && !loading ? <p className="mt-0.5 text-xs leading-5 text-muted">{hint}</p> : null}
      </div>
    </Card>
  );
}
