import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yIssues } from './helpers';

test('home → emergency gap grid → district', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  await page.getByRole('link', { name: /Kunar.Nangarhar earthquake/ }).first().click();
  await expect(page).toHaveURL(/\/emergencies\/kunar-nangarhar-earthquake-2025/);
  await expect(page.getByRole('heading', { level: 1, name: /Kunar.Nangarhar earthquake/ })).toBeVisible();
  // After a client-side navigation the title streams in with the page metadata.
  await expect(page).toHaveTitle(/Kunar.Nangarhar earthquake – Rana/);
  // The gap caption with deliveries or promises recorded (seeded data); the need caption with none (real data).
  const grid = page.getByRole('table', { name: /^(Missing quantity per item|Estimated need per item) in each district/ });
  await expect(grid).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  await grid.getByRole('link', { name: 'Noorgal' }).click();
  await expect(page).toHaveURL(/\/districts\/AF1514/);
  await expect(page.getByRole('heading', { level: 1, name: /Noorgal/ })).toBeVisible();
  await expect(page).toHaveTitle(/Noorgal district · Kunar.Nangarhar earthquake – Rana/);
  await expect(page.getByText('Children under 18')).toBeVisible();
  await expectNoSeriousA11yIssues(page);
});

test('phone width shows one item at a time with item chips', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/emergencies/kunar-nangarhar-earthquake-2025?item=cash');
  const chips = page.getByRole('navigation', { name: 'Item shown in the grid' });
  await expect(chips.getByRole('link', { name: 'Cash' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('columnheader', { name: /^Cash (missing|needed)$/ })).toBeVisible();
  await chips.getByRole('link', { name: 'Tents' }).click();
  await expect(page).toHaveURL(/item=tent/);
  await expect(page.getByRole('columnheader', { name: /^Tents (missing|needed)$/ })).toBeVisible();
});

test('search page and header suggestions', async ({ page }) => {
  await page.goto('/search?q=noor');
  await expect(page.getByRole('heading', { name: 'Places' })).toBeVisible();
  await expect(page.getByRole('link', { name: /DISTRICT\s*Noorgal/ })).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  await page.goto('/data');
  const box = page.getByRole('combobox', { name: 'Search' });
  // The full name: since 21 Nov 2026 "noorg" also finds the OSM village Senoorg (Shighnan), listed first.
  await box.fill('noorgal');
  const list = page.getByRole('listbox', { name: 'Suggestions' });
  await expect(list.getByRole('option').first()).toBeVisible();
  await box.press('ArrowDown');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/districts\/AF1514/);
});

test('open data lists the datasets and the API', async ({ page }) => {
  await page.goto('/data');
  await expect(page.getByRole('heading', { level: 1, name: 'Open data' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Need by district and item, CSV/ })).toHaveAttribute('href', '/v1/exports/grid.csv');
  await expect(page.locator('#method')).toBeVisible();
  await expectNoSeriousA11yIssues(page);
});

test('unknown pages answer 404 with the ledger message', async ({ page }) => {
  const res = await page.goto('/this-page-does-not-exist');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: /This page is not in the ledger/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'All emergencies' })).toBeVisible();

  const district = await page.goto('/districts/AF9999');
  expect(district?.status()).toBe(404);
  const emergency = await page.goto('/emergencies/no-such-emergency');
  expect(emergency?.status()).toBe(404);
  await expectNoSeriousA11yIssues(page);
});

test('password forms post, so a tap before the page is ready never puts a password in the URL', async ({ page }) => {
  for (const path of ['/sign-in', '/sign-in/reset?token=e2e-only', '/sign-in/invitation?token=e2e-only']) {
    await page.goto(path);
    const forms = page.locator('form:has(input[type="password"])');
    expect(await forms.count(), path).toBeGreaterThan(0);
    for (const form of await forms.all()) await expect(form, path).toHaveAttribute('method', 'post');
  }
});
