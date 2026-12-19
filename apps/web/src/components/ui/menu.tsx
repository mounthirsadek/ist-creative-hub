'use client';

import * as DM from '@radix-ui/react-dropdown-menu';
import type { ReactNode } from 'react';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';

export interface MenuAction { key: string; label: string; icon?: LucideIcon; onSelect: () => void; destructive?: boolean; disabled?: boolean; hidden?: boolean }

export const menuContentClass = 'animate-pop-in z-[60] min-w-48 rounded-xl border border-line bg-surface p-1 shadow-pop';
export const menuItemClass =
  'flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm text-fg outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-2';

/** Keyboard-operable dropdown menu (Radix). */
export function Menu({ trigger, actions, align = 'end', label }: { trigger: ReactNode; actions: MenuAction[]; align?: 'start' | 'end'; label?: string }) {
  const { dir } = useI18n();
  const visible = actions.filter((a) => !a.hidden);
  if (!visible.length) return null;
  return (
    <DM.Root dir={dir}>
      <DM.Trigger asChild aria-label={label}>{trigger}</DM.Trigger>
      <DM.Portal>
        <DM.Content align={align} sideOffset={6} className={menuContentClass}>
          {visible.map((a) => (
            <DM.Item key={a.key} disabled={a.disabled} onSelect={a.onSelect} data-testid={`menu-${a.key}`} className={cn(menuItemClass, a.destructive && 'text-danger')}>
              {a.icon ? <a.icon aria-hidden className="size-4 shrink-0" /> : null}
              {a.label}
            </DM.Item>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

export function RowMenu({ actions, label }: { actions: MenuAction[]; label: string }) {
  return (
    <Menu
      label={label}
      actions={actions}
      trigger={
        <button type="button" data-testid="row-menu" className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
          <MoreHorizontal aria-hidden className="size-4.5" />
        </button>
      }
    />
  );
}
