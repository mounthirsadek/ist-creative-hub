import { describe, expect, it } from 'vitest';
import { NAV, canAccessRoute, canAll, canAny, filterNav, findNavItem, homeFor } from './nav';

const keys = (perms: readonly string[]) => filterNav(perms).flatMap((g) => g.items.map((i) => i.key));

const EMPLOYEE = ['resources.search', 'downloads.request', 'assets.view', 'subscriptions.view', 'providers.freepik.access'];
const DESIGNER = [...EMPLOYEE, 'downloads.execute', 'ai.generate_image', 'ai.upscale', 'providers.magnific.access', 'licenses.view'];
const ALL = [...new Set(NAV.flatMap((g) => g.items.flatMap((i) => i.anyOf)))];

describe('navigation filtering', () => {
  it('shows only the universal items to a user with no permissions', () => {
    expect(keys([])).toEqual(['approvals', 'dashboard', 'notifications', 'settings']);
  });

  it('hides administration from employees and designers', () => {
    const employee = keys(EMPLOYEE);
    expect(employee).toEqual(expect.arrayContaining(['dashboard', 'resources', 'favorites', 'downloads', 'assets', 'providers']));
    for (const hidden of ['aiWorkspace', 'employees', 'integrations', 'auditLogs', 'systemHealth', 'reports', 'financialAnalytics']) expect(employee).not.toContain(hidden);
    const designer = keys(DESIGNER);
    expect(designer).toContain('aiWorkspace');
    expect(designer).toContain('licenses');
    expect(designer).not.toContain('integrations');
    expect(designer.length).toBeGreaterThan(employee.length);
  });

  it('shows everything to a user holding every permission, and drops empty groups otherwise', () => {
    expect(keys(ALL)).toHaveLength(NAV.flatMap((g) => g.items).length);
    expect(filterNav(EMPLOYEE).map((g) => g.key)).not.toContain('analytics');
    expect(filterNav(new Set(['reports.view'])).map((g) => g.key)).toContain('analytics');
  });

  it('financial analytics needs reports.financial, not just reports.view', () => {
    expect(keys(['reports.view'])).toEqual(expect.arrayContaining(['reports', 'usageAnalytics']));
    expect(keys(['reports.view'])).not.toContain('financialAnalytics');
    expect(keys(['reports.financial'])).toContain('financialAnalytics');
  });
});

describe('route guards', () => {
  it('blocks known routes without the permission, including nested paths and trailing slashes', () => {
    expect(canAccessRoute('/integrations', EMPLOYEE)).toBe(false);
    expect(canAccessRoute('/integrations/', EMPLOYEE)).toBe(false);
    expect(canAccessRoute('/audit-logs/abc', EMPLOYEE)).toBe(false);
    expect(canAccessRoute('/integrations', ['integrations.manage'])).toBe(true);
    expect(canAccessRoute('/resources', EMPLOYEE)).toBe(true);
  });

  it('lets universal and unknown routes through (unknown routes render the 404 page)', () => {
    expect(canAccessRoute('/dashboard', [])).toBe(true);
    expect(canAccessRoute('/settings', [])).toBe(true);
    expect(canAccessRoute('/does-not-exist', [])).toBe(true);
  });

  it('does not confuse routes that share a prefix', () => {
    expect(findNavItem('/reports')?.key).toBe('reports');
    expect(findNavItem('/resources-old')).toBeUndefined();
    expect(findNavItem('/usage-analytics')?.key).toBe('usageAnalytics');
  });

  it('lands on search when the user can search, otherwise on the dashboard', () => {
    expect(homeFor(EMPLOYEE)).toBe('/resources');
    expect(homeFor(['audit.view'])).toBe('/dashboard');
  });

  it('canAny / canAll accept arrays and sets', () => {
    expect(canAny(new Set(['a']), ['a', 'b'])).toBe(true);
    expect(canAny(['c'], ['a', 'b'])).toBe(false);
    expect(canAny([], [])).toBe(true);
    expect(canAll(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(canAll(new Set(['a']), ['a', 'b'])).toBe(false);
  });

  it('every nav item has a unique key and href', () => {
    const items = NAV.flatMap((g) => g.items);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    expect(new Set(items.map((i) => i.href)).size).toBe(items.length);
  });

  it('has no company, department, project or role pages', () => {
    for (const path of ['/companies', '/departments', '/projects', '/roles', '/credits']) expect(findNavItem(path)).toBeUndefined();
  });
});
