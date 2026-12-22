/** Navigation model + route guards. Items are hidden (and their routes blocked) unless the user holds ANY of `anyOf`. */

export interface NavItem {
  key: string;
  href: string;
  icon: string;
  /** Empty = every signed-in user. */
  anyOf: readonly string[];
}
export interface NavGroup {
  key: string;
  items: NavItem[];
}

const PROVIDER_ACCESS = ['providers.envato_elements.access', 'providers.freepik.access', 'providers.magnific.access'] as const;
export const AI_PERMISSIONS = ['ai.generate_image', 'ai.generate_video', 'ai.upscale'] as const;

/** The first group is always visible; the others are folded until opened, so everyday work is a handful of links. */
export const NAV: NavGroup[] = [
  {
    key: 'main',
    items: [
      { key: 'resources', href: '/resources', icon: 'Search', anyOf: ['resources.search'] },
      { key: 'aiWorkspace', href: '/ai-workspace', icon: 'Sparkles', anyOf: [...AI_PERMISSIONS, 'ai.view_all'] },
      { key: 'downloads', href: '/downloads', icon: 'Download', anyOf: ['downloads.request', 'downloads.execute', 'downloads.view_all'] },
      { key: 'approvals', href: '/approvals', icon: 'ClipboardCheck', anyOf: [] },
      { key: 'dashboard', href: '/dashboard', icon: 'LayoutDashboard', anyOf: [] },
    ],
  },
  {
    key: 'more',
    items: [
      { key: 'projects', href: '/projects', icon: 'FolderKanban', anyOf: ['projects.view'] },
      { key: 'favorites', href: '/favorites', icon: 'Heart', anyOf: ['resources.search'] },
      { key: 'assets', href: '/assets', icon: 'Images', anyOf: ['assets.view'] },
      { key: 'licenses', href: '/licenses', icon: 'FileBadge', anyOf: ['licenses.view', 'licenses.manage'] },
      { key: 'extension', href: '/extension', icon: 'Puzzle', anyOf: ['resources.search'] },
      { key: 'providers', href: '/providers', icon: 'Plug', anyOf: [...PROVIDER_ACCESS, 'integrations.manage', 'employees.manage', 'licenses.manage'] },
      { key: 'notifications', href: '/notifications', icon: 'Bell', anyOf: [] },
      { key: 'settings', href: '/settings', icon: 'Settings', anyOf: [] },
    ],
  },
  {
    key: 'management',
    items: [
      { key: 'companies', href: '/companies', icon: 'Building2', anyOf: ['companies.manage'] },
      { key: 'departments', href: '/departments', icon: 'Network', anyOf: ['departments.manage'] },
      { key: 'employees', href: '/employees', icon: 'Users', anyOf: ['employees.view', 'employees.manage'] },
      { key: 'roles', href: '/roles', icon: 'ShieldCheck', anyOf: ['roles.manage'] },
      { key: 'subscriptions', href: '/subscriptions', icon: 'CreditCard', anyOf: ['subscriptions.view'] },
      { key: 'credits', href: '/credits', icon: 'Coins', anyOf: ['credits.view', 'credits.manage', 'budgets.manage'] },
    ],
  },
  {
    key: 'analytics',
    items: [
      { key: 'reports', href: '/reports', icon: 'FileBarChart', anyOf: ['reports.view'] },
      { key: 'usageAnalytics', href: '/usage-analytics', icon: 'Activity', anyOf: ['reports.view'] },
      { key: 'financialAnalytics', href: '/financial-analytics', icon: 'LineChart', anyOf: ['reports.financial'] },
    ],
  },
  {
    key: 'administration',
    items: [
      { key: 'integrations', href: '/integrations', icon: 'Cable', anyOf: ['integrations.manage'] },
      { key: 'auditLogs', href: '/audit-logs', icon: 'ScrollText', anyOf: ['audit.view'] },
      { key: 'systemHealth', href: '/system-health', icon: 'HeartPulse', anyOf: ['system.health'] },
    ],
  },
];

export type PermissionSet = ReadonlySet<string> | readonly string[];

function has(perms: PermissionSet, key: string): boolean {
  return Array.isArray(perms) ? perms.includes(key) : (perms as ReadonlySet<string>).has(key);
}

export function canAny(perms: PermissionSet, anyOf: readonly string[]): boolean {
  return anyOf.length === 0 || anyOf.some((p) => has(perms, p));
}
export function canAll(perms: PermissionSet, allOf: readonly string[]): boolean {
  return allOf.every((p) => has(perms, p));
}

/** Navigation visible to a user: items they may open; empty groups are dropped. */
export function filterNav(perms: PermissionSet, nav: NavGroup[] = NAV): NavGroup[] {
  return nav.map((g) => ({ ...g, items: g.items.filter((i) => canAny(perms, i.anyOf)) })).filter((g) => g.items.length > 0);
}

/** The nav item that owns a pathname (longest matching prefix). */
export function findNavItem(pathname: string, nav: NavGroup[] = NAV): NavItem | undefined {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return nav
    .flatMap((g) => g.items)
    .filter((i) => clean === i.href || clean.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/** Route guard: unknown routes are allowed through (they render the 404 page); known routes need the item's permission. */
export function canAccessRoute(pathname: string, perms: PermissionSet, nav: NavGroup[] = NAV): boolean {
  const item = findNavItem(pathname, nav);
  return !item || canAny(perms, item.anyOf);
}

/** Where a user lands after signing in: straight to finding images, or the dashboard for roles that do not search. */
export function homeFor(perms: PermissionSet): string {
  return canAny(perms, ['resources.search']) ? '/resources' : '/dashboard';
}
