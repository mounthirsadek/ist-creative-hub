'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { filterNav, findNavItem, homeFor } from '@/lib/nav';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import { NAV_ICONS } from './nav-icons';
import { Brand } from './brand';

export function SidebarNav({ collapsed, onNavigate, unread, toDecide }: { collapsed?: boolean; onNavigate?: () => void; unread?: number; toDecide?: number }) {
  const { permissions } = useAuth();
  const { t } = useI18n();
  const pathname = usePathname();
  const groups = useMemo(() => filterNav(permissions), [permissions]);
  const active = findNavItem(pathname)?.key;
  const uid = useId();
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  return (
    <nav aria-label={t('nav.primary')} data-testid="sidebar-nav" className="flex-1 overflow-y-auto px-3 pb-6">
      {groups.map((group) => {
        const foldable = group.key !== 'main';
        // A folded group opens by itself while one of its pages is showing.
        const open = !foldable || (opened[group.key] ?? group.items.some((i) => i.key === active));
        return (
        <div key={group.key} className={cn('mt-2', !foldable && 'mb-4')}>
          {!foldable ? null : (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={`${uid}-${group.key}`}
              title={collapsed ? t(`nav.groups.${group.key}`) : undefined}
              data-testid={`navgroup-${group.key}`}
              onClick={() => setOpened((o) => ({ ...o, [group.key]: !open }))}
              className={cn('flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-[13px] font-medium text-sidebar-muted hover:bg-white/8 hover:text-sidebar-fg focus-visible:outline-white', collapsed && 'justify-center px-0')}
            >
              <span className={cn('flex-1 text-start', collapsed && 'sr-only')}>{t(`nav.groups.${group.key}`)}</span>
              <ChevronDown aria-hidden className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')} />
            </button>
          )}
          <ul id={`${uid}-${group.key}`} hidden={!open} className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = NAV_ICONS[item.icon];
              const isActive = active === item.key;
              const count = item.key === 'notifications' ? unread : item.key === 'approvals' ? toDecide : undefined;
              const label = t(`nav.${item.key}`);
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    data-testid={`nav-${item.key}`}
                    aria-current={isActive ? 'page' : undefined}
                    title={collapsed ? label : undefined}
                    className={cn(
                      'group relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-sidebar-muted transition-colors hover:bg-white/8 hover:text-sidebar-fg focus-visible:outline-white',
                      isActive && 'bg-sidebar-active text-sidebar-fg',
                      collapsed && 'justify-center px-0',
                    )}
                  >
                    {isActive ? <span aria-hidden className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-[#5eead4]" /> : null}
                    {Icon ? <Icon aria-hidden className="size-[18px] shrink-0" /> : null}
                    <span className={cn('min-w-0 flex-1 truncate', collapsed && 'sr-only')}>{label}</span>
                    {count ? (
                      <span className={cn('tabular rounded-full bg-[#5eead4] px-1.5 text-[11px] leading-5 font-semibold text-[#06231f]', collapsed && 'absolute end-1 top-1 px-1 leading-4')}>
                        {count > 99 ? '99+' : count}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
        );
      })}
    </nav>
  );
}

export function SidebarHeader({ collapsed }: { collapsed?: boolean }) {
  const { permissions } = useAuth();
  return (
    <div className={cn('flex h-16 shrink-0 items-center px-5 text-sidebar-fg', collapsed && 'justify-center px-0')}>
      <Link href={homeFor(permissions)} className="rounded-lg focus-visible:outline-white" aria-label="IST Creative Hub">
        <Brand compact={collapsed} />
      </Link>
    </div>
  );
}
