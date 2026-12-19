import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { acceptPolicyIfShown, newSession, openNav, settle, shot } from './helpers';

/**
 * Creative flows against the MOCK providers (Freepik mock for resources, Magnific mock for AI) and the
 * manual Envato workflow. One designer session is shared to stay within the API's sign-in rate limit.
 */
test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const runId = Date.now().toString(36);
const envatoUrl = `https://elements.envato.com/e2e-brand-kit-${runId}-ABC${runId.slice(-4).toUpperCase()}`;

test.beforeAll(async ({ browser }) => {
  ({ context, page } = await newSession(browser, 'designer', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }));
});
test.afterAll(async () => {
  await context?.close();
});

/** Accepts every pending provider policy shown as a banner on the resource page. */
async function clearPendingPolicies() {
  for (let i = 0; i < 4; i++) {
    const review = page.locator('[data-testid^="ack-"]').first();
    if (!(await review.isVisible().catch(() => false))) return;
    await review.click();
    await acceptPolicyIfShown(page, 10_000);
    await settle(page);
  }
}

test('mock Freepik: search, open a result and download it', async () => {
  await openNav(page, 'resources');
  await expect(page.getByTestId('resource-search-form')).toBeVisible();
  await settle(page);
  await clearPendingPolicies();

  await page.getByTestId('resource-search-input').fill('business team');
  await page.getByTestId('resource-search-submit').click();
  const freepik = page.getByTestId('results-freepik');
  await expect(freepik).toBeVisible();
  await expect(freepik.getByTestId('mock-badge').first()).toBeVisible();
  const cards = freepik.getByTestId('resource-card');
  await expect(cards.first()).toBeVisible();
  const count = await cards.count();
  expect(count).toBeGreaterThan(0);

  await cards.nth(Math.floor(Math.random() * count)).click();
  const drawer = page.getByTestId('resource-drawer');
  await expect(drawer).toBeVisible();
  // Costs are estimates and must be labelled as such.
  await expect(drawer.getByTestId('estimated-credits')).toContainText(/estimated/i);
  const project = drawer.getByTestId('download-project');
  const projectValue = await project.locator('option').nth(1).getAttribute('value');
  if (projectValue) await project.selectOption(projectValue);

  await drawer.getByTestId('download-submit').click();
  await acceptPolicyIfShown(page);
  // The same resource may have been requested in an earlier run: confirm the duplicate warning.
  const duplicate = page.getByTestId('confirm-dialog');
  if (await duplicate.isVisible().catch(() => false)) await page.getByTestId('confirm-action').click();
  else {
    await Promise.race([page.getByTestId('download-outcome').waitFor(), duplicate.waitFor()]).catch(() => undefined);
    if (await duplicate.isVisible().catch(() => false)) await page.getByTestId('confirm-action').click();
  }

  const outcome = page.getByTestId('download-outcome');
  await expect(outcome).toBeVisible();
  await expect(outcome).toHaveAttribute('data-status', 'COMPLETED');
  const link = outcome.getByTestId('download-file-link');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('rel', /noopener/);
  await page.keyboard.press('Escape');

  await openNav(page, 'downloads');
  await expect(page.getByTestId('downloads-table').getByTestId('table-row').first()).toBeVisible();
});

test('mock AI generation runs to completion', async () => {
  await openNav(page, 'aiWorkspace');
  const form = page.getByTestId('ai-form');
  await expect(form).toBeVisible();
  await form.getByTestId('ai-type').selectOption('TEXT_TO_IMAGE');
  await expect(form.getByTestId('ai-model')).not.toHaveValue('');
  const prompt = `E2E ${runId}: abstract teal brand backdrop`;
  await form.getByTestId('ai-prompt').fill(prompt);
  const project = form.getByTestId('ai-project');
  const projectValue = await project.locator('option').nth(1).getAttribute('value');
  expect(projectValue, 'designer has at least one project').toBeTruthy();
  await project.selectOption(projectValue as string);
  await expect(form.getByTestId('ai-estimate')).toContainText(/estimated/i);
  await expect(page.getByTestId('mock-badge').first()).toBeVisible();

  await form.getByTestId('ai-submit').click();
  await acceptPolicyIfShown(page);

  const job = page.getByTestId('ai-jobs').getByTestId('ai-job').filter({ hasText: prompt }).first();
  await expect(job).toBeVisible();
  await expect(job, 'the mock job completes (requires the API background worker)').toHaveAttribute('data-status', 'COMPLETED', { timeout: 75_000 });
  await expect(job.getByTestId('ai-outputs-grid').locator('li').first()).toBeVisible();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await page.getByTestId('toast').first().waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => undefined);
  await page.screenshot({ path: shot('ai-workspace.png') });
});

test('manual Envato request goes to approval, and the department manager approves it', async ({ browser }) => {
  await openNav(page, 'resources');
  await settle(page);
  await clearPendingPolicies();
  await page.getByTestId('resource-search-input').fill('brand kit');
  await page.getByTestId('resource-search-submit').click();
  await expect(page.getByTestId('results-envato_elements')).toBeVisible();
  await page.getByTestId('manual-request-envato_elements').click();

  const dialog = page.getByTestId('manual-request-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('manual-url').fill(envatoUrl);
  const project = dialog.getByTestId('manual-project');
  const projectValue = await project.locator('option').nth(1).getAttribute('value');
  if (projectValue) await project.selectOption(projectValue);
  await dialog.locator('textarea').first().fill(`E2E ${runId}: brochure artwork for the Q1 campaign`);
  await dialog.getByTestId('manual-submit').click();
  await acceptPolicyIfShown(page);
  const outcome = page.getByTestId('download-outcome');
  await expect(outcome).toBeVisible();
  await expect(outcome).toHaveAttribute('data-status', 'PENDING_APPROVAL');
  await page.keyboard.press('Escape');

  // The requester sees it under "My requests".
  await openNav(page, 'approvals');
  await page.getByTestId('tab-mine').click();
  await expect(page.getByTestId('approvals-mine').getByTestId('table-row').first()).toBeVisible();

  // The department manager decides.
  const manager = await newSession(browser, 'manager');
  try {
    const m = manager.page;
    await openNav(m, 'approvals');
    const inbox = m.getByTestId('approvals-inbox');
    await expect(inbox.getByTestId('table-row').first()).toBeVisible();
    const pendingBefore = await inbox.getByTestId('table-row').count();
    await inbox.getByTestId('table-row').first().getByTestId('approval-open').click();
    const drawer = m.getByTestId('approval-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('approval-timeline')).toBeVisible();
    await drawer.getByTestId('approval-comment').fill('Approved for the campaign (e2e).');
    const decided = m.waitForResponse((r) => /\/approvals\/[^/]+\/decision$/.test(r.url()) && r.request().method() === 'POST');
    await drawer.getByTestId('approval-approve').click();
    expect((await decided).status()).toBeLessThan(300);
    await expect(m.getByTestId('toast').first()).toBeVisible();
    await expect(async () => expect(await inbox.getByTestId('table-row').count()).toBeLessThan(pendingBefore)).toPass({ timeout: 15_000 });
  } finally {
    await manager.context.close();
  }

  // Back as the designer: the request moved on from "pending approval" to the manual download step.
  await page.goto('/downloads');
  const row = page.getByTestId('downloads-table').getByTestId('table-row').first();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(/pending approval/i);
});
