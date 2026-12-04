import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yIssues, NEEDS_SEED, ORG_ADMIN, SEEDED, signIn } from './helpers';

// Privacy policy and account deletion, linked from the footer and from the phone apps' store
// listings. Nothing here reaches the API's deletion endpoint: the signed-in request is answered by a
// stand-in, so the seeded account is never asked to be deleted.

test('the privacy policy is public, marked as a draft and linked from the footer', async ({ page }) => {
  await page.goto('/emergencies');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
  await expect(page.locator('main').getByRole('note')).toContainText('Draft, to be reviewed');
  await expect(page.getByRole('heading', { name: 'People who receive aid' })).toBeVisible();
  const apps = page.getByRole('region', { name: 'The phone apps' });
  await expect(apps).toContainText('the Android app opens the phone’s camera app');
  await expect(apps).toContainText('keeps it on the phone for 30 days');
  await expect(apps).toContainText('left out of phone backups');
  await expect(page.getByRole('region', { name: 'What we keep, who sees it and for how long' }).getByRole('row')).toHaveCount(7);
  await expectNoSeriousA11yIssues(page);
});

test('account deletion explains the steps to a signed-out visitor', async ({ page }) => {
  await page.goto('/privacy');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Delete an account' }).click();
  await expect(page).toHaveURL(/\/account\/delete$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Delete your account' })).toBeVisible();
  await expect(page.getByRole('list').filter({ hasText: 'signed out on every device' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to continue' })).toHaveAttribute('href', '/sign-in?next=/account/delete');
  await expect(page.getByRole('button', { name: 'Delete my account' })).toHaveCount(0);
  await expectNoSeriousA11yIssues(page);
});

test('a signed-in account can request deletion', async ({ page }) => {

  test.skip(!SEEDED, NEEDS_SEED);
  await signIn(page, ORG_ADMIN, '/sign-in?next=/account/delete');
  await expect(page).toHaveURL(/\/account\/delete$/);
  await expect(page.getByText(`(${ORG_ADMIN})`)).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  // Nothing is sent until the box is ticked.
  let sent: unknown = null;
  await page.route('**/bff/me/deletion-request', async (route) => {
    sent = route.request().postDataJSON();
    // A stand-in for POST /me/deletion-request (202); the seeded account is never asked to be deleted.
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ id: '0b7c2a8e-4d3f-4a51-9f0e-6c1d2b3a4e5f', status: 'pending', createdAt: '2026-11-20T10:00:00.000Z', completedAt: null }),
    });
  });
  const confirm = page.getByRole('checkbox', { name: /I want this account deleted/ });
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(confirm).toHaveAttribute('aria-invalid', 'true');
  await expect(confirm).toBeFocused();
  await expect(page.getByText('Tick the box to confirm')).toBeVisible();
  expect(sent).toBeNull();

  await page.getByLabel('Why are you leaving? (optional)').fill('  Leaving the organisation ');
  await confirm.check();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Deletion requested' })).toContainText('Until then you can still sign in');
  // The confirmation stays in the browser; the API takes only the trimmed reason. The session is kept.
  expect(sent).toEqual({ reason: 'Leaving the organisation' });
  await page.goto('/account');
  await expect(page).toHaveURL(/\/account$/);
});

test('the account page links to deletion', async ({ page }) => {

  test.skip(!SEEDED, NEEDS_SEED);
  await signIn(page, ORG_ADMIN, '/sign-in?next=/account');
  await page.getByRole('link', { name: 'Delete your account' }).click();
  await expect(page).toHaveURL(/\/account\/delete$/);
});
