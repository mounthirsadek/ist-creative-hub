import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { DEMO_PASSWORD, emailOf, shot } from './helpers';

/** Loads the packaged Chrome extension in a real browser and downloads through the mock provider. */
test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let worker: Worker;
let popup: Page;
const item = `https://www.magnific.com/free-photo/team-meeting_${Date.now() % 1e9}.htm`;

/** A popup opened as a tab has no "current page", so the link is handed over the way the right-click menu does it. */
async function openPopup(link?: string) {
  await worker.evaluate((l) => (globalThis as any).chrome.storage.session.set({ pendingLink: l ?? '' }), link); // eslint-disable-line @typescript-eslint/no-explicit-any
  await popup.goto(`chrome-extension://${worker.url().split('/')[2]}/popup.html`);
}

test.beforeAll(async ({ baseURL }) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ich-ext-'));
  execFileSync('node', [path.resolve(__dirname, '../../extension/pack.mjs'), dir], { env: { ...process.env, EXTENSION_SERVER_URL: baseURL } });
  context = await chromium.launchPersistentContext('', { channel: 'chromium', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`], viewport: { width: 340, height: 560 }, deviceScaleFactor: 2, locale: 'en-GB' });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  popup = await context.newPage();
});
test.afterAll(async () => {
  await context?.close();
});

test('signs in, opens the item and downloads it', async () => {
  await openPopup(item);
  await popup.locator('#email').fill(emailOf('designer'));
  await popup.locator('#password').fill('wrong-password');
  await popup.getByRole('button', { name: 'Sign in' }).click();
  await expect(popup.getByRole('alert')).toContainText(/invalid/i);
  await popup.locator('#password').fill(DEMO_PASSWORD);
  await popup.getByRole('button', { name: 'Sign in' }).click();

  const agree = popup.locator('#agree');
  const download = popup.locator('#download');
  await expect(agree.or(download)).toBeVisible();
  if (await agree.isVisible()) {
    await agree.check();
    await popup.getByRole('button', { name: /accept/i }).click();
  }
  await expect(download).toBeVisible();
  await expect(popup.locator('h1')).toContainText('[MOCK]');
  await expect(popup.locator('#account')).toContainText(`${emailOf('designer')} · IST Markets`);
  await popup.screenshot({ path: shot('extension-popup.png') });

  // An account whose company has no credits is told exactly which company that is.
  await context.route('**/api/v1/downloads', (r) => r.fulfill({ status: 402, json: { error: { code: 'NO_CREDIT_ALLOCATION', message: 'none' } } }), { times: 1 });
  await download.click();
  await expect(popup.getByRole('alert')).toContainText('IST Markets has no credits yet');

  await download.click();
  await expect(popup.locator('#saved')).toBeVisible();
  const files = await worker.evaluate(() => (globalThis as any).chrome.downloads.search({})); // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(files).toHaveLength(1);
});

test('warns before the same image is counted twice', async () => {
  await openPopup(item);
  await popup.locator('#download').click();
  await expect(popup.getByRole('alert')).toContainText(/already requested/i);
  await expect(popup.locator('#download')).toHaveText('Download again');
});

test('explains pages that are not a single image, stays signed in, and signs out', async () => {
  await openPopup('https://www.magnific.com/photos/team');
  await expect(popup.getByRole('alert')).toContainText(/not the page of a single image/i);
  // Even with no access token left, the stored session continues without asking for a password.
  await worker.evaluate(() => (globalThis as any).chrome.storage.session.remove('access')); // eslint-disable-line @typescript-eslint/no-explicit-any
  await openPopup();
  await expect(popup.locator('#link')).toBeVisible();
  await popup.locator('#logout').click();
  await expect(popup.locator('#email')).toBeVisible();
  await openPopup(item);
  await expect(popup.locator('#email')).toBeVisible();
});
