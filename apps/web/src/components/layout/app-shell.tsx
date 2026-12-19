'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { FlaskConical, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { canAccessRoute } from '@/lib/nav';
import { useI18n } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import type { AdminDashboard, MyDashboard, Notification } from '@/lib/types';
import type { Paged } from '@/lib/api';
import { createPersistentStore, usePersistentStore } from '@/lib/store';
import { Drawer } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';
import { CompanyProvider } from './company-context';
import { SidebarHeader, SidebarNav } from './sidebar';
import { Topbar } from './topbar';
import { Forbidden, Splash } from './status-pages';

const sidebarStore = createPersistentStore<'open' | 'collapsed'>('ich.sidebar', 'open', ['open', 'collapsed']);

/** Demo / mock disclosure shown on every page while the environment contains demonstration or simulated data. */
function DataNoticeBanner() {
  const { t } = useI18n();
  const { can } = useAuth();
  const isAdmin = can('dashboard.admin');
  const admin = useApiQuery<AdminDashboard>(isAdmin ? '/dashboard/admin' : null, {}, { staleTime: 60_000 });
  const mine = useApiQuery<MyDashboard>(!isAdmin ? '/dashboard/me' : null, undefined, { staleTime: 60_000 });
  const demoSeed = admin.data?.dataNotice.demoSeed ?? false;
  const mockNames = admin.data?.dataNotice.mockConnections ?? mine.data?.services.filter((s) => s.isMock).map((s) => s.name) ?? [];
  const hasMock = (admin.data?.dataNotice.containsMockData ?? false) || mockNames.length > 0;
  if (!demoSeed && !hasMock) return null;
  return (
    <div role="note" data-testid="demo-banner" className="flex items-start gap-2.5 border-b border-mock/25 bg-mock-soft px-4 py-2 text-[13px] leading-5 text-mock sm:px-6">
      <FlaskConical aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0">
        {demoSeed ? <strong className="font-semibold">{t('demo.bannerTitle')}</strong> : <strong className="font-semibold">{t('demo.mockTitle')}</strong>}{' '}
        <span className="text-fg/85">{demoSeed ? t('demo.bannerBody') : ''}{hasMock ? ` ${t('demo.mockBody', { names: mockNames.join(', ') || '—' })}` : ''}</span>
      </p>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { status, user, permissions, can } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const collapsed = usePersistentStore(sidebarStore) === 'collapsed';

  useEffect(() => {
    if (status === 'anonymous') {
      const next = pathname && pathname !== '/dashboard' ? `?next=${encodeURIComponent(pathname)}` : '';
      router.replace(`/login${next}`);
    } else if (status === 'authenticated' && user?.mustChangePassword) {
      router.replace('/change-password');
    }
  }, [status, user, pathname, router]);

  const ready = status === 'authenticated' && !!user && !user.mustChangePassword;
  const notifications = useApiQuery<Paged<Notification> & { unread: number }>(ready ? '/notifications' : null, { pageSize: 1, unread: 'true' }, { refetchInterval: 60_000, staleTime: 20_000 });
  const inbox = useApiQuery<Paged<unknown>>(ready && can('approvals.decide') && user?.scope !== 'SELF' ? '/approvals' : null, { view: 'inbox', status: 'PENDING', pageSize: 1 }, { refetchInterval: 60_000, staleTime: 20_000 });

  if (!ready) return <Splash />;
  const allowed = canAccessRoute(pathname, permissions);
  const unread = notifications.data?.unread ?? 0;
  const toDecide = inbox.data?.meta.total ?? 0;

  return (
    <CompanyProvider>
      <a href="#main-content" className="sr-only z-[200] rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-fg focus:not-sr-only focus:fixed focus:start-3 focus:top-3">
        {t('nav.skipToContent')}
      </a>
      <div className="flex min-h-dvh">
        <aside data-testid="sidebar" data-collapsed={collapsed} className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col bg-gradient-to-b from-sidebar to-sidebar-2 transition-[width] duration-200 lg:flex', collapsed ? 'w-[72px]' : 'w-64')}>
          <SidebarHeader collapsed={collapsed} />
          <SidebarNav collapsed={collapsed} unread={unread} toDecide={toDecide} />
        </aside>

        <Drawer open={mobileOpen} onOpenChange={setMobileOpen} title={t('nav.primary')} side="start" width="max-w-[18rem]" bare testId="mobile-nav">
          <div className="flex h-full flex-col bg-gradient-to-b from-sidebar to-sidebar-2">
            <div className="flex items-center justify-between pe-3">
              <SidebarHeader />
              <button type="button" onClick={() => setMobileOpen(false)} aria-label={t('common.close')} className="grid size-10 place-items-center rounded-lg text-sidebar-muted hover:bg-white/10 hover:text-white focus-visible:outline-white">
                <X aria-hidden className="size-5" />
              </button>
            </div>
            <SidebarNav onNavigate={() => setMobileOpen(false)} unread={unread} toDecide={toDecide} />
          </div>
        </Drawer>

        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar onOpenMobileNav={() => setMobileOpen(true)} collapsed={collapsed} onToggleCollapsed={() => sidebarStore.set(collapsed ? 'open' : 'collapsed')} unread={unread} />
          <DataNoticeBanner />
          <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1480px] min-w-0 flex-1 px-4 py-6 focus-visible:outline-none sm:px-6 lg:px-8">
            {allowed ? children : <Forbidden />}
          </main>
          <footer className="border-t border-line px-4 py-4 text-xs text-muted sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-2">
              <span>© {new Date().getFullYear()} IST Group · {t('footer.internal')}</span>
              {canAccessRoute('/providers', permissions) ? <Link href="/providers" className="hover:text-fg hover:underline">{t('footer.usagePolicies')}</Link> : null}
            </div>
          </footer>
        </div>
      </div>
    </CompanyProvider>
  );
}
