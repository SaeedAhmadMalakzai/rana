import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { cleanJoinRun, cleanUsers } from './db-cleanup';
import { ADMIN, expectNoSeriousA11yIssues, NEEDS_SEED, ORG_ADMIN, SEEDED, signIn } from './helpers';
import { apiHasJoinCode, joinAsApplicant } from './join-helpers';

// Account deletion end to end (App Store and Play): a throwaway applicant asks on /account/delete,
// a platform administrator completes it on the admin screen (WEB-14). Everything the run made is
// deleted again afterwards (e2e/db-cleanup.ts); the seeded accounts are never asked to be deleted.

const RUN = Date.now().toString(36);
const STARTED = new Date(Date.now() - 5_000);
const created: string[] = [];

test.describe('account deletion, asked and completed', () => {

  test.skip(!SEEDED, NEEDS_SEED);
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async () => {
    test.skip(!(await apiHasJoinCode()), 'The running API has no join code step yet');
  });

  test.afterAll(() => {
    cleanUsers(created);
    cleanJoinRun(RUN, ORG_ADMIN, STARTED);
  });

  test('a signed-in account asks; an administrator completes it', async ({ browser }) => {
    const email = `e2e-join-${RUN}-c@example.org`;
    const applicant = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await applicant.newPage();
    await joinAsApplicant(page, { orgName: `E2E Join Delete ${RUN}`, email, password: `Field-check ${randomUUID()}` });
    const me = (await (await page.request.get('/bff/me')).json()) as { user: { id: string } };
    created.push(me.user.id);

    await page.goto('/account/delete');
    await page.getByLabel('Why are you leaving? (optional)').fill('E2E check of account deletion');
    await page.getByRole('checkbox', { name: /I want this account deleted/ }).check();
    await page.getByRole('button', { name: 'Delete my account' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Deletion requested' })).toContainText('Until then you can still sign in');
    await applicant.close();

    const admin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await admin.newPage();
    await signIn(adminPage, ADMIN, '/sign-in?next=/coordination/deletion-requests');
    await expect(adminPage.getByRole('link', { name: /Account deletions/ })).toBeVisible();
    const row = adminPage.getByRole('article').filter({ hasText: email });
    await expect(row).toContainText('E2E check of account deletion');
    await expectNoSeriousA11yIssues(adminPage);
    await row.getByRole('button', { name: 'Complete deletion' }).click();
    await row.getByRole('button', { name: 'Delete the account for good' }).click();
    await expect(row.getByRole('status')).toHaveText('E2E Applicant’s account is deleted.');
    await adminPage.reload();
    await expect(adminPage.getByRole('article').filter({ hasText: email })).toHaveCount(0);
    await admin.close();
  });

  test('the admin screen is for platform administrators only', async ({ page }) => {
    await signIn(page, ORG_ADMIN);
    await page.goto('/coordination/deletion-requests');
    await expect(page.getByText('This page is not in the ledger')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Account deletions' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Account deletions/ })).toHaveCount(0);
    // The API's notification link lands on the screen (and its sign-in check).
    const link = await page.request.get('/admin/deletion-requests?r=x', { maxRedirects: 0 });
    expect(link.status()).toBe(307);
    expect(link.headers().location).toBe('/coordination/deletion-requests?r=x');
  });
});
