import { expect, test } from '@playwright/test';
import { acceptPolicyIfShown, DEMO_PASSWORD, newSession, openNav, settle, shot } from './helpers';

/** The whole point of the user form: one dialog sets access and credits, and they apply to that person's first download. */
test.use({ actionTimeout: 15_000, navigationTimeout: 20_000 });

test('an administrator creates a user with access and credits, and that user downloads straight away', async ({ browser }) => {
  test.setTimeout(180_000);
  const email = `new.user.${Date.now()}@demo.ist.local`;
  const admin = await newSession(browser, 'admin', { deviceScaleFactor: 2 });
  const page = admin.page;
  await openNav(page, 'employees');
  await page.getByTestId('create-button').click();
  const dialog = page.getByTestId('employee-dialog');
  await dialog.getByLabel(/^Full name/).fill('New Test User');
  await dialog.getByLabel(/mail/i).fill(email);
  await expect(dialog.getByLabel('Freepik / Magnific stock')).toBeChecked();
  await expect(dialog.getByLabel('AI images')).not.toBeChecked();
  await dialog.getByLabel('AI images').click();
  // An administrator needs no switches, so they disappear.
  await dialog.getByLabel(/^Account type/).selectOption('admin');
  await expect(dialog.getByLabel('AI images')).toHaveCount(0);
  await dialog.getByLabel(/^Account type/).selectOption('employee');
  await expect(dialog.getByLabel('AI images')).toBeChecked();
  await dialog.getByLabel(/^Credits/).fill('25');
  await settle(page);
  await page.screenshot({ path: shot('user-form.png') });
  await dialog.getByTestId('form-submit').click();
  const temporary = (await page.getByTestId('temp-password').textContent())!.trim();
  await page.getByTestId('temp-password-dialog').getByRole('button', { name: 'Done' }).click();

  const context = await browser.newContext();
  const user = await context.newPage();
  await user.goto('/login');
  await user.getByTestId('login-form').locator('input[type="email"]').fill(email);
  await user.locator('input[autocomplete="current-password"]').fill(temporary);
  await user.getByTestId('login-submit').click();
  await user.waitForURL('**/change-password');
  const password = `${DEMO_PASSWORD}-New1!`;
  await user.locator('input[autocomplete="current-password"]').fill(temporary);
  for (const field of await user.locator('input[autocomplete="new-password"]').all()) await field.fill(password);
  await user.locator('button[type="submit"]').click();
  // Changing the password keeps the person signed in.
  await expect(user.getByTestId('credit-chip')).toContainText('25');
  // Accept the usage policies of the services that are switched on.
  await settle(user);
  await user.locator('[data-testid^="ack-"]').first().click();
  await acceptPolicyIfShown(user, 10_000);
  await user.getByTestId('resource-search-input').fill('skyline');
  await user.getByTestId('resource-search-submit').click();
  await expect(user.getByTestId('results-freepik')).toBeVisible();
  // Envato is switched off for this account, so it is not mentioned at all.
  await expect(user.getByTestId('results-envato_elements')).toHaveCount(0);
  await user.getByTestId('results-freepik').getByTestId('resource-card').first().click();
  await acceptPolicyIfShown(user);
  await user.getByTestId('download-submit').click();
  await acceptPolicyIfShown(user);
  await expect(user.getByTestId('download-outcome')).toBeVisible();

  // Back as the administrator: the balance went down, and changing it takes one field.
  await page.getByRole('searchbox').or(page.getByLabel(/Search by name/)).first().fill(email);
  const row = page.getByTestId('employees-table').getByTestId('table-row').filter({ hasText: email });
  await expect(row).toHaveCount(1);
  await row.click();
  const drawer = page.getByTestId('employee-drawer');
  await expect(drawer.getByTestId('employee-credits')).not.toHaveText('25');
  await settle(page);
  await page.screenshot({ path: shot('user-details.png') });
  await drawer.getByTestId('employee-edit').click();
  await dialog.getByLabel(/^Credits/).fill('500');
  await dialog.getByTestId('form-submit').click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('500');
  await context.close();
  await admin.context.close();
});
