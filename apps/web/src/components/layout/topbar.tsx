'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import * as DM from '@radix-ui/react-dropdown-menu';
import { Bell, Building2, Coins, KeyRound, LogOut, Menu as MenuIcon, PanelLeft, PanelLeftClose, Search, Settings, UserRound } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import type { CreditSummary } from '@/lib/types';
import { formatCompact, initials } from '@/lib/format';
import { menuContentClass, menuItemClass } from '@/components/ui/menu';
import { useCompanies } from './company-context';
import { LanguageSwitcher, ThemeToggle } from './prefs-controls';
import { CreditsDialog } from './credits-dialog';
import { cn } from '@/lib/cn';

const iconBtn = 'relative grid size-10 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg';

export function Topbar({ onOpenMobileNav, collapsed, onToggleCollapsed, unread }: { onOpenMobileNav: () => void; collapsed: boolean; onToggleCollapsed: () => void; unread: number }) {
  const { user, can, logout } = useAuth();
  const { t, locale, dir } = useI18n();
  const router = useRouter();
  const { companies, companyId, setCompanyId, multi } = useCompanies();
  const [creditsOpen, setCreditsOpen] = useState(false);
  const credits = useApiQuery<CreditSummary>('/credits/me', undefined, { staleTime: 30_000 });
  const CollapseIcon = collapsed ? PanelLeft : PanelLeftClose;

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-1.5 border-b border-line bg-surface/90 px-3 backdrop-blur-md sm:gap-2 sm:px-5">
      <button type="button" className={cn(iconBtn, 'lg:hidden')} onClick={onOpenMobileNav} aria-label={t('nav.openMenu')} data-testid="mobile-nav-button">
        <MenuIcon aria-hidden className="size-5" />
      </button>
      <button type="button" className={cn(iconBtn, 'hidden lg:grid')} onClick={onToggleCollapsed} aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')} aria-pressed={collapsed} data-testid="sidebar-collapse">
        <CollapseIcon aria-hidden className="rtl-flip size-[18px]" />
      </button>

      {/* Company context */}
      <div className="flex min-w-0 items-center gap-2" data-testid="company-context">
        <Building2 aria-hidden className="hidden size-4 shrink-0 text-muted sm:block" />
        {multi ? (
          <>
            <label htmlFor="company-context-select" className="sr-only">{t('topbar.companyContext')}</label>
            <select
              id="company-context-select"
              value={companyId ?? ''}
              onChange={(e) => setCompanyId(e.target.value || undefined)}
              className="h-9 max-w-[9.5rem] min-w-0 truncate rounded-lg border border-transparent bg-transparent pe-6 text-sm font-medium text-fg hover:border-line-strong sm:max-w-56"
            >
              <option value="">{t('topbar.allCompanies')}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </>
        ) : (
          <span className="max-w-[9.5rem] truncate text-sm font-medium text-fg sm:max-w-56">{user?.company?.name ?? '—'}</span>
        )}
      </div>

      <div className="flex-1" />

      {can('resources.search') ? (
        <>
          <Link href="/resources" data-testid="global-search" className="hidden h-10 w-56 items-center gap-2 rounded-lg border border-line-strong bg-surface-2/60 px-3 text-sm text-muted transition-colors hover:border-muted hover:text-fg xl:flex">
            <Search aria-hidden className="size-4" />
            <span className="truncate">{t('topbar.search')}</span>
          </Link>
          <Link href="/resources" className={cn(iconBtn, 'hidden sm:grid xl:hidden')} aria-label={t('topbar.search')}>
            <Search aria-hidden className="size-[18px]" />
          </Link>
        </>
      ) : null}

      <button type="button" onClick={() => setCreditsOpen(true)} data-testid="credit-chip" aria-label={t('topbar.creditsAria', { n: credits.data ? credits.data.effectiveAvailable : '—' })} className="tabular inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2.5 text-[13px] font-semibold text-accent-strong transition-colors hover:border-accent sm:px-3">
        <Coins aria-hidden className="size-4" />
        <span>{credits.data ? formatCompact(credits.data.effectiveAvailable, locale) : '—'}</span>
        <span className="hidden font-medium md:inline">{t('topbar.credits')}</span>
      </button>

      <Link href="/notifications" className={iconBtn} aria-label={unread ? t('topbar.notificationsUnread', { n: unread }) : t('topbar.notifications')} data-testid="notifications-bell">
        <Bell aria-hidden className="size-[18px]" />
        {unread ? (
          <span data-testid="unread-count" className="tabular absolute end-1 top-1 min-w-[18px] rounded-full bg-[#b42318] px-1 text-center text-[10px] leading-[18px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>
        ) : null}
      </Link>

      <ThemeToggle className="hidden sm:grid" />
      <LanguageSwitcher className="hidden sm:grid" />

      <DM.Root dir={dir}>
        <DM.Trigger asChild>
          <button type="button" data-testid="user-menu" aria-label={t('topbar.userMenu', { name: user?.fullName ?? '' })} className="flex shrink-0 items-center gap-2.5 rounded-full p-0.5 pe-0.5 transition-colors hover:bg-surface-2 md:pe-3">
            <span aria-hidden className="grid size-9 place-items-center rounded-full bg-primary text-[13px] font-semibold text-primary-fg">{initials(user?.fullName)}</span>
            <span className="hidden min-w-0 text-start leading-tight md:block">
              <span className="block max-w-36 truncate text-[13px] font-semibold text-fg">{user?.fullName}</span>
              <span className="block max-w-36 truncate text-[11px] text-muted">{user?.jobTitle ?? user?.email}</span>
            </span>
          </button>
        </DM.Trigger>
        <DM.Portal>
          <DM.Content align="end" sideOffset={8} className={cn(menuContentClass, 'w-64')}>
            <div className="border-b border-line px-3 py-2.5">
              <p className="truncate text-sm font-semibold text-fg">{user?.fullName}</p>
              <p className="truncate text-xs text-muted">{user?.email}</p>
              <p className="mt-1 truncate text-xs text-muted">{user?.roles.map((r) => t(`roles.names.${r}`, undefined, r)).join(' · ')}</p>
            </div>
            <div className="p-1 sm:hidden">
              <div className="flex items-center justify-between px-1.5">
                <span className="text-xs text-muted">{t('prefs.appearance')}</span>
                <span className="flex"><ThemeToggle /><LanguageSwitcher /></span>
              </div>
            </div>
            <DM.Item className={menuItemClass} onSelect={() => router.push('/settings?tab=profile')} data-testid="menu-profile"><UserRound aria-hidden className="size-4" />{t('topbar.profile')}</DM.Item>
            <DM.Item className={menuItemClass} onSelect={() => router.push('/settings?tab=security')}><KeyRound aria-hidden className="size-4" />{t('topbar.security')}</DM.Item>
            <DM.Item className={menuItemClass} onSelect={() => router.push('/settings')}><Settings aria-hidden className="size-4" />{t('nav.settings')}</DM.Item>
            <DM.Separator className="my-1 h-px bg-line" />
            <DM.Item className={cn(menuItemClass, 'text-danger')} onSelect={() => { void logout().then(() => router.replace('/login')); }} data-testid="menu-logout"><LogOut aria-hidden className="rtl-flip size-4" />{t('auth.signOut')}</DM.Item>
          </DM.Content>
        </DM.Portal>
      </DM.Root>
      <CreditsDialog open={creditsOpen} onOpenChange={setCreditsOpen} />
    </header>
  );
}
