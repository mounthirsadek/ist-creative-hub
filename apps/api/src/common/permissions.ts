import { RoleScope } from '@prisma/client';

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
  ['downloads.view_all', 'View download history of others (within scope)', 'Creative'],
  ['approvals.decide', 'Approve or reject requests', 'Approvals'],
  ['approvals.manage_rules', 'Manage approval rules', 'Approvals'],
  ['ai.generate_image', 'Generate AI images', 'AI'],
  ['ai.generate_video', 'Generate AI videos', 'AI'],
  ['ai.upscale', 'Use upscaling and enhancement tools', 'AI'],
  ['ai.view_all', 'View AI jobs of others (within scope)', 'AI'],
  ['credits.manage', 'Manage credits', 'Finance'],
  ['credits.view', 'View credit accounts (within scope)', 'Finance'],
  ['budgets.manage', 'Manage budgets', 'Finance'],
  ['reports.view', 'View reports', 'Analytics'],
  ['reports.export', 'Export reports', 'Analytics'],
  ['reports.financial', 'View financial reports', 'Analytics'],
  ['licenses.manage', 'Manage licensing documents', 'Compliance'],
  ['licenses.view', 'View license records', 'Compliance'],
  ['assets.view', 'View asset library', 'Assets'],
  ['assets.manage', 'Upload and manage assets', 'Assets'],
  ['projects.view', 'View projects', 'Projects'],
  ['projects.manage', 'Manage projects', 'Projects'],
  ['employees.view', 'View employees', 'Organization'],
  ['employees.manage', 'Manage employees', 'Organization'],
  ['companies.manage', 'Manage companies', 'Organization'],
  ['departments.manage', 'Manage departments', 'Organization'],
  ['roles.manage', 'Manage roles and permissions', 'Organization'],
  ['integrations.manage', 'Manage API connections', 'Administration'],
  ['audit.view', 'Access audit logs', 'Administration'],
  ['settings.manage', 'Manage system settings', 'Administration'],
  ['system.health', 'View system health', 'Administration'],
  ['dashboard.admin', 'View administrator dashboard', 'Analytics'],
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number][0];
export const ALL_PERMISSION_KEYS = PERMISSIONS.map((p) => p[0]) as PermissionKey[];

const CREATIVE_BASE: PermissionKey[] = [
  'subscriptions.view', 'resources.search', 'downloads.request', 'downloads.execute', 'projects.view', 'assets.view', 'licenses.view',
  'providers.envato_elements.access', 'providers.freepik.access', 'providers.magnific.access',
];

export interface DefaultRole {
  key: string;
  name: string;
  description: string;
  scope: RoleScope;
  permissions: PermissionKey[];
}

export const DEFAULT_ROLES: DefaultRole[] = [
  { key: 'super_admin', name: 'Super Administrator', description: 'Full access across the whole organization.', scope: 'ORGANIZATION', permissions: ALL_PERMISSION_KEYS },
  {
    key: 'company_admin', name: 'Company Administrator', description: 'Administers a single company.', scope: 'COMPANY',
    permissions: ALL_PERMISSION_KEYS.filter((k) => !['companies.manage', 'settings.manage', 'roles.manage'].includes(k)),
  },
  {
    key: 'department_manager', name: 'Department Manager', description: 'Manages a department: approvals, projects and usage.', scope: 'DEPARTMENT',
    permissions: [...CREATIVE_BASE, 'approvals.decide', 'downloads.view_all', 'ai.view_all', 'ai.generate_image', 'ai.upscale', 'credits.view', 'reports.view', 'reports.export', 'projects.manage', 'employees.view', 'assets.manage', 'licenses.manage'],
  },
  {
    key: 'finance_manager', name: 'Finance Manager', description: 'Controls budgets, credits and financial reporting.', scope: 'ORGANIZATION',
    permissions: ['subscriptions.view', 'subscriptions.view_costs', 'credits.manage', 'credits.view', 'budgets.manage', 'approvals.decide', 'reports.view', 'reports.export', 'reports.financial', 'employees.view', 'projects.view', 'licenses.view', 'dashboard.admin', 'downloads.view_all', 'ai.view_all'],
  },
  {
    key: 'it_admin', name: 'IT Administrator', description: 'Manages integrations, accounts and system health.', scope: 'ORGANIZATION',
    permissions: ['integrations.manage', 'employees.view', 'employees.manage', 'departments.manage', 'roles.manage', 'audit.view', 'settings.manage', 'system.health', 'subscriptions.view', 'subscriptions.manage', 'dashboard.admin', 'reports.view'],
  },
  { key: 'graphic_designer', name: 'Graphic Designer', description: 'Stock assets, AI images and upscaling.', scope: 'SELF', permissions: [...CREATIVE_BASE, 'ai.generate_image', 'ai.upscale', 'assets.manage'] },
  { key: 'video_editor', name: 'Video Editor', description: 'Stock assets, AI images and AI video.', scope: 'SELF', permissions: [...CREATIVE_BASE, 'ai.generate_image', 'ai.generate_video', 'ai.upscale', 'assets.manage'] },
  { key: 'marketing_specialist', name: 'Marketing Specialist', description: 'Stock assets and AI images for campaigns.', scope: 'SELF', permissions: [...CREATIVE_BASE, 'ai.generate_image', 'assets.manage'] },
  { key: 'web_developer', name: 'Web Developer', description: 'Stock assets and templates for web projects.', scope: 'SELF', permissions: [...CREATIVE_BASE, 'assets.manage'] },
  { key: 'employee', name: 'Employee', description: 'Can browse and submit download requests.', scope: 'SELF', permissions: ['subscriptions.view', 'resources.search', 'downloads.request', 'projects.view', 'assets.view', 'providers.envato_elements.access', 'providers.freepik.access'] },
  {
    key: 'auditor', name: 'Auditor', description: 'Read-only access to records, reports and audit logs.', scope: 'ORGANIZATION',
    permissions: ['subscriptions.view', 'subscriptions.view_costs', 'credits.view', 'reports.view', 'reports.export', 'reports.financial', 'licenses.view', 'assets.view', 'projects.view', 'employees.view', 'audit.view', 'downloads.view_all', 'ai.view_all', 'dashboard.admin'],
  },
];

export const SCOPE_RANK: Record<RoleScope, number> = { SELF: 0, DEPARTMENT: 1, COMPANY: 2, ORGANIZATION: 3 };
