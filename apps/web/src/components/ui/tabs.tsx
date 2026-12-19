'use client';

import * as RT from '@radix-ui/react-tabs';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';

export interface TabDef { value: string; label: ReactNode; count?: number | null; hidden?: boolean }

/** Accessible tabs (arrow-key navigation, roving tabindex). Scrolls horizontally on narrow screens. */
export function Tabs({ tabs, value, onValueChange, children, className, label }: { tabs: TabDef[]; value: string; onValueChange: (v: string) => void; children: ReactNode; className?: string; label?: string }) {
  const { dir } = useI18n();
  return (
    <RT.Root value={value} onValueChange={onValueChange} dir={dir} className={className}>
      <div className="-mx-1 mb-5 relative overflow-x-auto px-1">
        <RT.List aria-label={label} className="inline-flex min-w-full gap-1 border-b border-line">
          {tabs.filter((x) => !x.hidden).map((tab) => (
            <RT.Trigger
              key={tab.value}
              value={tab.value}
              data-testid={`tab-${tab.value}`}
              className={cn(
                '-mb-px inline-flex h-10 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted transition-colors hover:text-fg',
                'data-[state=active]:border-accent data-[state=active]:text-fg',
              )}
            >
              {tab.label}
              {tab.count !== undefined && tab.count !== null ? <span className="tabular rounded-full bg-surface-2 px-1.5 text-[11px] leading-5 text-muted">{tab.count}</span> : null}
            </RT.Trigger>
          ))}
        </RT.List>
      </div>
      {children}
    </RT.Root>
  );
}

export function TabPanel({ value, children, className }: { value: string; children: ReactNode; className?: string }) {
  return (
    <RT.Content value={value} className={cn('focus-visible:outline-none', className)} tabIndex={-1}>
      {children}
    </RT.Content>
  );
}
