import { expect, test, type Page } from '@playwright/test';
import { login, logout, openNav } from './helpers';

async function navKeys(page: Page): Promise<string[]> {
  await expect(page.getByTestId('sidebar-nav')).toBeVisible();
  return page.getByTestId('sidebar-nav').locator('[data-testid^="nav-"]').evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace('nav-', '')));
}

const ADMIN_ONLY = ['companies', 'roles', 'integrations', 'auditLogs', 'systemHealth', 'financialAnalytics'];

test.describe('role-based navigation', () => {
  test('admin, employee and designer see different navigation, and routes are guarded', async ({ page }) => {
    await login(page, 'admin');
    const admin = await navKeys(page);
    for (const key of [...ADMIN_ONLY, 'dashboard', 'resources', 'aiWorkspace', 'employees', 'subscriptions', 'credits', 'approvals', 'reports', 'settings']) expect(admin, `admin sees ${key}`).toContain(key);
    await openNav(page, 'dashboard');
    await expect(page.getByTestId('admin-stats')).toBeVisible();
    await page.goto('/integrations');
    await expect(page.getByTestId('connection-list')).toBeVisible();
    await logout(page);

    await login(page, 'employee');
    const employee = await navKeys(page);
    for (const key of ADMIN_ONLY) expect(employee, `employee must not see ${key}`).not.toContain(key);
    expect(employee).not.toContain('aiWorkspace');
    expect(employee).not.toContain('employees');
    for (const key of ['dashboard', 'notifications', 'resources', 'approvals', 'settings']) expect(employee).toContain(key);
    await openNav(page, 'dashboard');
    await expect(page.getByTestId('employee-stats')).toBeVisible();
    // Hidden routes are also blocked when opened directly.
    for (const route of ['/integrations', '/audit-logs', '/roles', '/ai-workspace']) {
      await page.goto(route);
      await expect(page.getByTestId('forbidden-page'), `${route} is blocked for employees`).toBeVisible();
    }
    await logout(page);

    await login(page, 'designer');
    const designer = await navKeys(page);
    expect(designer).toContain('aiWorkspace');
    expect(designer).toContain('resources');
    for (const key of ADMIN_ONLY) expect(designer, `designer must not see ${key}`).not.toContain(key);
    await page.goto('/system-health');
    await expect(page.getByTestId('forbidden-page')).toBeVisible();
    await page.goto('/ai-workspace');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('forbidden-page')).toHaveCount(0);

    expect(admin.length).toBeGreaterThan(designer.length);
    expect(designer.length).toBeGreaterThan(employee.length);
  });
});
