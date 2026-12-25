/**
 * The switches on a user account. Each one stands for the API permissions a task needs, so nobody has to know the
 * permission catalogue. `own` permissions belong to one switch only; `needs` may be shared between switches.
 */
export interface AccessSwitch {
  key: string;
  group: 'use' | 'manage';
  own: readonly string[];
  needs?: readonly string[];
}

const STOCK = ['resources.search', 'downloads.request'];
const AI = ['providers.magnific.access'];

export const ACCESS_SWITCHES: readonly AccessSwitch[] = [
  { key: 'stock', group: 'use', own: ['providers.freepik.access'], needs: STOCK },
  { key: 'envato', group: 'use', own: ['providers.envato_elements.access'], needs: STOCK },
  { key: 'direct', group: 'use', own: ['downloads.execute'] },
  { key: 'aiImages', group: 'use', own: ['ai.generate_image'], needs: AI },
  { key: 'aiVideo', group: 'use', own: ['ai.generate_video'], needs: AI },
  { key: 'upscale', group: 'use', own: ['ai.upscale'], needs: AI },
  { key: 'library', group: 'use', own: ['assets.view', 'assets.manage', 'licenses.view'] },
  { key: 'approve', group: 'manage', own: ['approvals.decide', 'downloads.view_all', 'ai.view_all'] },
  { key: 'people', group: 'manage', own: ['employees.view', 'employees.manage', 'credits.view', 'credits.manage'] },
  { key: 'reports', group: 'manage', own: ['reports.view', 'reports.export', 'reports.financial', 'dashboard.admin'] },
  { key: 'subscriptions', group: 'manage', own: ['subscriptions.manage', 'subscriptions.view_costs'], needs: ['subscriptions.view'] },
  { key: 'integrations', group: 'manage', own: ['integrations.manage', 'system.health', 'settings.manage', 'approvals.manage_rules', 'licenses.manage'] },
  { key: 'audit', group: 'manage', own: ['audit.view'] },
];

/** What a new account starts with: find and download stock, keep files. */
export const DEFAULT_ACCESS: readonly string[] = ['stock', 'direct', 'library'];

const all = (s: AccessSwitch) => [...s.own, ...(s.needs ?? [])];

/** `partial` = the account holds some, but not all, of what the switch stands for (possible for older accounts). */
export function switchState(s: AccessSwitch, permissions: readonly string[]): 'on' | 'partial' | 'off' {
  if (!s.own.some((p) => permissions.includes(p))) return 'off';
  return all(s).every((p) => permissions.includes(p)) ? 'on' : 'partial';
}

export const switchesOn = (permissions: readonly string[]) => ACCESS_SWITCHES.filter((s) => switchState(s, permissions) !== 'off').map((s) => s.key);

/** Applies only the switches that changed, so untouched partial access stays exactly as it was. */
export function applySwitches(current: readonly string[], selected: readonly string[]): string[] {
  const before = switchesOn(current);
  const result = new Set(current);
  const kept = new Set(ACCESS_SWITCHES.filter((s) => selected.includes(s.key)).flatMap(all));
  for (const s of ACCESS_SWITCHES) {
    const on = selected.includes(s.key);
    if (on === before.includes(s.key)) continue;
    for (const p of all(s)) {
      if (on) result.add(p);
      else if (!kept.has(p)) result.delete(p);
    }
  }
  return [...result].sort();
}

/** Whether `actor` may change `target`: administrators everyone, others only accounts without wider access. */
export function canManageAccount(actor: { isAdmin: boolean; permissions: readonly string[] }, target: { isAdmin: boolean; permissions: readonly string[] }) {
  return actor.isAdmin || (!target.isAdmin && target.permissions.every((p) => actor.permissions.includes(p)));
}
