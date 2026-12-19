'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo } from 'react';
import { filterNav, findNavItem } from '@/lib/nav';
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
  return (
    <nav aria-label={t('nav.primary')} data-testid="sidebar-nav" className="flex-1 overflow-y-auto px-3 pb-6">
      {groups.map((group) => (
        <div key={group.key} className="mt-5 first:mt-2">
          {collapsed ? <div aria-hidden className="mx-2 mb-2 border-t border-white/10" /> : <h2 className="mb-1.5 px-3 text-[11px] font-semibold tracking-[0.08em] text-sidebar-muted uppercase">{t(`nav.groups.${group.key}`)}</h2>}
          <ul className="space-y-0.5">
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
      ))}
    </nav>
  );
}

export function SidebarHeader({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className={cn('flex h-16 shrink-0 items-center px-5 text-sidebar-fg', collapsed && 'justify-center px-0')}>
      <Link href="/dashboard" className="rounded-lg focus-visible:outline-white" aria-label="IST Creative Hub">
        <Brand compact={collapsed} />
      </Link>
    </div>
  );
}
