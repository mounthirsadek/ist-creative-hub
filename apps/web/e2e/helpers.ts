import path from 'node:path';
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';

/** Demo accounts created by the API seed. Documented development defaults; override through the environment. */
export const DEMO_DOMAIN = process.env.E2E_DEMO_DOMAIN ?? 'demo.ist.local';
/** The password you passed as SEED_PASSWORD when seeding the demo data. There is deliberately no built-in default. */
export const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? '';
if (!DEMO_PASSWORD) throw new Error('Set E2E_DEMO_PASSWORD to the SEED_PASSWORD used for `pnpm db:seed` before running the end-to-end tests.');
export type DemoUser = 'admin' | 'finance' | 'it' | 'auditor' | 'markets.admin' | 'manager' | 'designer' | 'video' | 'marketer' | 'employee' | 're.designer';
export const emailOf = (user: DemoUser) => process.env[`E2E_${user.replace(/\W/g, '_').toUpperCase()}_EMAIL`] ?? `${user}@${DEMO_DOMAIN}`;

export const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? path.resolve(__dirname, '../../../docs/screenshots');
export const shot = (name: string) => path.join(SCREENSHOT_DIR, name);

const CSRF = { 'X-Requested-With': 'ich-web' };

/** Signs in through the UI. The API limits sign-ins per minute, so a rate-limited attempt waits and retries. */
export async function login(page: Page, user: DemoUser, password = DEMO_PASSWORD): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.goto('/login');
    const form = page.getByTestId('login-form');
    await form.locator('input[type="email"]').fill(emailOf(user));
    await form.locator('input[autocomplete="current-password"]').fill(password);
    const response = page.waitForResponse((r) => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST');
    await page.getByTestId('login-submit').click();
    const status = (await response).status();
    if (status === 429) {
      await page.waitForTimeout(15_000);
      continue;
    }
    expect(status, `sign-in as ${user}`).toBeLessThan(300);
    await page.waitForURL(/\/(dashboard|resources)$/);
    await expect(page.getByTestId('user-menu')).toBeVisible();
    return;
  }
  throw new Error(`Could not sign in as ${user}: still rate limited`);
}

export async function newSession(browser: Browser, user: DemoUser, options: Parameters<Browser['newContext']>[0] = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await login(page, user);
  return { context, page };
}

export async function logout(page: Page): Promise<void> {
  await page.getByTestId('user-menu').click();
  await page.getByTestId('menu-logout').click();
  await page.waitForURL(/\/login(\?.*)?$/);
}

/** Clicks a navigation link, unfolding its group first when needed. */
export async function clickNav(nav: Locator, key: string): Promise<void> {
  const link = nav.getByTestId(`nav-${key}`);
  if (!(await link.isVisible())) await nav.locator('div', { has: nav.page().getByTestId(`nav-${key}`) }).last().locator('[data-testid^="navgroup-"]').click();
  await link.click();
}

/** In-app navigation (keeps the in-memory session; no full reload). */
export async function openNav(page: Page, key: string): Promise<void> {
  await clickNav(page.getByTestId('sidebar-nav'), key);
}

/** Accepts the provider usage policy dialog if the API asked for it (HTTP 428). */
export async function acceptPolicyIfShown(page: Page, timeout = 2_500): Promise<boolean> {
  const dialog = page.getByTestId('policy-dialog');
  try {
    await dialog.waitFor({ state: 'visible', timeout });
  } catch {
    return false;
  }
  await dialog.getByRole('checkbox').check();
  await page.getByTestId('policy-accept').click();
  await dialog.waitFor({ state: 'hidden' });
  return true;
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'horizontal page overflow in px').toBeLessThanOrEqual(1);
}

/** Waits until the page has settled (data loaded, skeletons gone). */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(350);
}

// ---------- API helpers used for idempotent test setup ----------

export async function apiLogin(request: APIRequestContext, user: DemoUser): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await request.post('/api/v1/auth/login', { headers: CSRF, data: { email: emailOf(user), password: DEMO_PASSWORD } });
    if (res.status() === 429) {
      await new Promise((r) => setTimeout(r, 15_000));
      continue;
    }
    if (!res.ok()) throw new Error(`API sign-in as ${user} failed: ${res.status()} ${await res.text()}`);
    return ((await res.json()) as { accessToken: string }).accessToken;
  }
  throw new Error(`API sign-in as ${user} is rate limited`);
}

export const authHeaders = (token: string) => ({ ...CSRF, Authorization: `Bearer ${token}` });
