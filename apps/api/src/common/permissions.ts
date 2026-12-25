/** Canonical permission catalogue. Keys are stable identifiers checked by the backend guard. */
export const PERMISSIONS = [
  ['subscriptions.view', 'View subscriptions', 'Subscriptions'],
  ['subscriptions.manage', 'Manage subscriptions', 'Subscriptions'],
  ['subscriptions.view_costs', 'View subscription costs and billing', 'Subscriptions'],
  ['providers.envato_elements.access', 'Access Envato Elements', 'Providers'],
  ['providers.freepik.access', 'Access Freepik stock content', 'Providers'],
  ['providers.magnific.access', 'Access Magnific AI', 'Providers'],
  ['resources.search', 'Search resources', 'Creative'],
  ['downloads.execute', 'Download authorized assets', 'Creative'],
  ['downloads.request', 'Submit download requests', 'Creative'],
  ['downloads.view_all', 'View download history of others', 'Creative'],
  ['approvals.decide', 'Approve or reject requests', 'Approvals'],
  ['approvals.manage_rules', 'Manage approval rules', 'Approvals'],
  ['ai.generate_image', 'Generate AI images', 'AI'],
  ['ai.generate_video', 'Generate AI videos', 'AI'],
  ['ai.upscale', 'Use upscaling and enhancement tools', 'AI'],
  ['ai.view_all', 'View AI jobs of others', 'AI'],
  ['credits.manage', 'Manage credits', 'Finance'],
  ['credits.view', 'View credits of others', 'Finance'],
  ['reports.view', 'View reports', 'Analytics'],
  ['reports.export', 'Export reports', 'Analytics'],
  ['reports.financial', 'View financial reports', 'Analytics'],
  ['licenses.manage', 'Manage licensing documents', 'Compliance'],
  ['licenses.view', 'View license records', 'Compliance'],
  ['assets.view', 'View asset library', 'Assets'],
  ['assets.manage', 'Upload and manage assets', 'Assets'],
  ['employees.view', 'View employees', 'People'],
  ['employees.manage', 'Manage employees', 'People'],
  ['integrations.manage', 'Manage API connections', 'Administration'],
  ['audit.view', 'Access audit logs', 'Administration'],
  ['settings.manage', 'Manage system settings', 'Administration'],
  ['system.health', 'View system health', 'Administration'],
  ['dashboard.admin', 'View administrator dashboard', 'Analytics'],
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number][0];
export const ALL_PERMISSION_KEYS = PERMISSIONS.map((p) => p[0]) as PermissionKey[];

/** Permissions that involve other people's records. Without any of them an account only ever sees its own. */
const SHARED_RECORDS: PermissionKey[] = [
  'subscriptions.manage', 'subscriptions.view_costs', 'downloads.view_all', 'approvals.decide', 'approvals.manage_rules', 'ai.view_all', 'credits.manage', 'credits.view',
  'reports.view', 'reports.export', 'reports.financial', 'licenses.manage', 'employees.view', 'employees.manage', 'integrations.manage', 'audit.view', 'settings.manage',
  'system.health', 'dashboard.admin',
];

export const scopeFor = (isAdmin: boolean, permissions: Set<string>) => (isAdmin || SHARED_RECORDS.some((p) => permissions.has(p)) ? 'ORGANIZATION' : 'SELF');
