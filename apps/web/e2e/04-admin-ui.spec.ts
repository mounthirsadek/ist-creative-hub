import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { clickNav, expectNoHorizontalOverflow, newSession, openNav, settle, shot } from './helpers';

/** Admin UI checks and the showcase screenshots (2x device scale). One admin session is shared. */
test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  ({ context, page } = await newSession(browser, 'admin', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }));
});
test.afterAll(async () => {
  await context?.close();
});

async function setTheme(theme: 'light' | 'dark' | 'system') {
  await page.getByTestId('theme-toggle').click();
  await page.getByTestId(`theme-${theme}`).click();
}
async function setLanguage(lang: 'en' | 'ar') {
  await page.getByTestId('language-switcher').click();
  await page.getByTestId(`lang-${lang}`).click();
}

test('dashboard (light): demo banner, mock labelling, charts', async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openNav(page, 'dashboard');
  await setTheme('light');
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect(page.getByTestId('admin-stats')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toContainText(/demonstration/i);
  await settle(page);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: shot('dashboard-light.png') });
});

test('dark mode applies and persists across a reload', async () => {
  await setTheme('dark');
  await expect(page.locator('html')).toHaveClass(/dark/);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number);
  expect((r ?? 255) + (g ?? 255) + (b ?? 255), `dark background, got ${bg}`).toBeLessThan(200);
  await page.reload();
  await expect(page.getByTestId('admin-stats')).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await settle(page);
  await page.screenshot({ path: shot('dashboard-dark.png') });
  await setTheme('light');
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});

test('Arabic switches the document to RTL and mirrors the layout', async () => {
  const ltrSidebar = await page.getByTestId('sidebar').boundingBox();
  expect(ltrSidebar?.x ?? 99).toBeLessThan(5);

  await setLanguage('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.getByTestId('sidebar-nav').getByTestId('nav-dashboard')).toContainText('لوحة المعلومات');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/[\u0600-\u06FF]/);

  // Mirrored: the sidebar is now on the right edge of the viewport.
  const rtlSidebar = await page.getByTestId('sidebar').boundingBox();
  expect(rtlSidebar).not.toBeNull();
  expect(Math.round((rtlSidebar?.x ?? 0) + (rtlSidebar?.width ?? 0))).toBe(1440);
  await settle(page);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: shot('dashboard-arabic-rtl.png') });

  // The choice persists across a reload, then switch back.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('admin-stats')).toBeVisible();
  await openNav(page, 'subscriptions');
  await expect(page.getByTestId('subscriptions-table')).toBeVisible();
  await settle(page);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: shot('subscriptions-arabic-rtl.png') });
  await setLanguage('en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});

test('integrations: connection list, the 8 statuses and the 10-step wizard', async () => {
  await openNav(page, 'integrations');
  await expect(page.getByTestId('connection-list').getByTestId('connection-card').first()).toBeVisible();
  await expect(page.getByTestId('connection-list').getByTestId('mock-badge').first()).toBeVisible();
  await expect(page.getByTestId('status-legend').locator('dt')).toHaveCount(8);

  await page.getByTestId('new-connection').click();
  const wizard = page.getByTestId('connection-wizard');
  await expect(wizard).toBeVisible();
  await expect(wizard.getByTestId('wizard-steps').locator('li')).toHaveCount(10);
  await expect(wizard.getByTestId('wizard-step-title')).toBeVisible();
  await expect(wizard.locator('[data-testid^="wizard-provider-"]').first()).toBeVisible();

  // Step 1 requires a provider before continuing.
  await wizard.getByTestId('wizard-next').click();
  await expect(wizard.getByRole('alert').first()).toBeVisible();
  await wizard.getByTestId('wizard-provider-freepik').click();
  await wizard.getByTestId('wizard-next').click();
  // Step 2: live / mock / manual.
  await expect(wizard.getByTestId('wizard-mode-LIVE')).toBeVisible();
  await expect(wizard.getByTestId('wizard-mode-MOCK')).toBeVisible();
  await expect(wizard.getByTestId('wizard-mode-MANUAL')).toBeVisible();
  await expect(wizard.getByTestId('wizard-name')).toBeVisible();
  await settle(page);
  await page.screenshot({ path: shot('integrations-wizard.png') });
  // Nothing is created: close the wizard before the connection is saved.
  await page.keyboard.press('Escape');
  const confirm = page.getByTestId('confirm-dialog');
  if (await confirm.isVisible().catch(() => false)) await page.getByTestId('confirm-action').click();
  await expect(wizard).toBeHidden();
});

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;
const ROUTES = ['dashboard', 'resources', 'aiWorkspace', 'employees', 'subscriptions', 'credits', 'approvals', 'integrations', 'reports', 'financialAnalytics', 'auditLogs', 'settings'];

for (const vp of VIEWPORTS) {
  test(`responsive at ${vp.width}×${vp.height}: no horizontal page overflow`, async () => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/dashboard');
    await expect(page.getByTestId('admin-stats')).toBeVisible();
    for (const key of ROUTES) {
      if (vp.width < 1024) {
        await page.getByTestId('mobile-nav-button').click();
        await clickNav(page.getByTestId('mobile-nav'), key);
        await expect(page.getByTestId('mobile-nav')).toBeHidden();
      } else {
        await openNav(page, key);
      }
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await settle(page);
      await expectNoHorizontalOverflow(page);
      if (key === 'dashboard' && vp.name !== 'desktop') await page.screenshot({ path: shot(`dashboard-${vp.name}.png`) });
      if (key === 'resources' && vp.name === 'mobile') await page.screenshot({ path: shot('resources-mobile.png') });
    }
  });
}
