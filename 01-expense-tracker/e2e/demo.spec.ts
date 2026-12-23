import { expect, test } from '@playwright/test';

test('a visitor can try the demo, import a statement and see it reflected', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Money in')).toBeVisible();
  await expect(page.getByText('Over budget').first()).toBeVisible();

  await page.goto('/import');
  await page.getByRole('button', { name: 'comma-separated statement' }).click();
  await expect(page.getByText(/11 new · 0 already imported · 1 skipped/)).toBeVisible();
  await page.getByRole('button', { name: 'Save 11 transactions' }).click();
  await expect(page.getByText('Imported 11 transactions')).toBeVisible();

  // The overlapping export should have its two shared lines flagged.
  await page.getByRole('button', { name: 'Import another file' }).click();
  await page.getByRole('button', { name: 'debit/credit export' }).click();
  await expect(page.getByText(/5 new · 2 already imported/)).toBeVisible();

  await page.goto('/transactions');
  await page.getByLabel('Search descriptions').fill('virgin active');
  await expect(page.getByText('GYM MEMBERSHIP VIRGIN ACTIVE')).toBeVisible();

  expect(errors).toEqual([]);
});

test('logged-out visitors are sent to the login page', async ({ page }) => {
  await page.goto('/budgets');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
});

test('the layout has no horizontal scroll', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('logging out returns to the login page and protects the app', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
  await page.goto('/transactions');
  await expect(page).toHaveURL(/\/login$/);
});

test('an expired session sends the user back to login', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await context.clearCookies();
  // Navigate inside the app (no reload) so the 401 handling is what's tested.
  const menu = page.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name: 'Transactions' }).last().click();
  await expect(page).toHaveURL(/\/login$/);
});
