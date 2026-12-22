import { expect, test } from '@playwright/test';
import { emailOf, login, logout } from './helpers';

test.describe('authentication', () => {
  test('anonymous visitors are sent to the sign-in page', async ({ page }) => {
    await page.goto('/dashboard');
    await page.waitForURL('**/login**');
    await expect(page.getByTestId('login-form')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });

  test('wrong password shows an error and no session is created', async ({ page }) => {
    await page.goto('/login');
    const form = page.getByTestId('login-form');
    await form.locator('input[type="email"]').fill(emailOf('employee'));
    await form.locator('input[autocomplete="current-password"]').fill('definitely-not-the-password');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('sign in, session survives a reload, tokens stay out of web storage, sign out', async ({ page }) => {
    await login(page, 'employee');
    await expect(page.getByTestId('resource-search-form')).toBeVisible();

    // The access token is kept in memory only: nothing token-like may be written to web storage.
    // eslint-disable-next-line no-restricted-globals -- the test inspects web storage to prove nothing is written there
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    expect(stored).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
    expect(stored.toLowerCase()).not.toContain('token');

    // A full reload restores the session from the httpOnly refresh cookie.
    await page.reload();
    await expect(page.getByTestId('user-menu')).toBeVisible();
    await expect(page).toHaveURL(/\/resources/);

    await logout(page);
    await expect(page.getByTestId('login-form')).toBeVisible();
    await page.goto('/downloads');
    await page.waitForURL('**/login**');
  });
});
