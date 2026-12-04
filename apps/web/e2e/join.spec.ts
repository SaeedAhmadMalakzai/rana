import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { cleanJoinRun } from './db-cleanup';
import { COORDINATOR, NEEDS_SEED, ORG_ADMIN, SEEDED, signIn, WRITES } from './helpers';
import { apiHasJoinCode, fillJoinForm, joinCode } from './join-helpers';

// "Ask to join" with an emailed code (decision 2). A run creates one applicant account, one pending
// organisation, its claim and the coordinators' notifications; afterAll deletes them again by the
// run id carried in every email and organisation name (e2e/db-cleanup.ts).
// Runs only against an API that has the code step (POST /auth/join/verify).

const RUN = Date.now().toString(36);
const STARTED = new Date(Date.now() - 5_000);

test.describe('ask to join with an emailed code (decision 2)', () => {
  test.skip(!SEEDED, WRITES);
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async () => {
    test.skip(!(await apiHasJoinCode()), 'The running API has no join code step yet');
  });

  test.afterAll(() => {
    if (SEEDED) cleanJoinRun(RUN, ORG_ADMIN, STARTED);
  });

  test('the request is created only after the code, then waits for approval', async ({ page }) => {
    const orgName = `E2E Join Check ${RUN}`;
    await page.goto('/sign-in');
    const email = `e2e-join-${RUN}-a@example.org`;
    const since = Date.now();
    await fillJoinForm(page, { orgName, email, password: `Field-check ${randomUUID()}` });

    await expect(page.getByRole('heading', { level: 2, name: 'Enter the code we emailed' })).toBeVisible();
    // Nothing exists yet: the organisation is not public and no account is signed in.
    expect((await page.request.get('/bff/me')).status()).toBe(401);

    const code = await joinCode(page, email, since);
    // A wrong code first: the API says how many tries are left; the boxes empty for another try.
    await page.getByLabel('Digit 1').fill(code === '000000' ? '111111' : '000000');
    await page.getByRole('button', { name: 'Send request to join' }).click();
    await expect(page.locator('#join-code-error')).toBeVisible();
    await page.getByLabel('Digit 1').fill(code);
    await page.getByRole('button', { name: 'Send request to join' }).click();

    await page.waitForURL(/\/sign-in\/pending/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${orgName} is waiting for approval`);
    await expect(page.getByRole('link', { name: 'Start a draft' })).toHaveCount(0);
    // An applicant has no workspace.
    await page.goto('/workspace');
    await expect(page).toHaveURL(/\/sign-in\/pending/);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/');
  });

  test('a coordinator sees the application on W17 and rejects it (decision 1)', async ({ page }) => {

    test.skip(!SEEDED, NEEDS_SEED);
    const orgName = `E2E Join Check ${RUN}`;
    await signIn(page, COORDINATOR, '/sign-in?next=/coordination/organisations');
    const card = page.getByRole('article', { name: orgName });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(`e2e-join-${RUN}-a@example.org`);
    await expect(card).toContainText('New organisation, no 3W history');
    await card.getByRole('button', { name: 'Reject' }).click();
    await card.getByLabel('Reason (sent to the applicant)').fill('E2E check: not a real organisation');
    await card.getByRole('button', { name: 'Reject the request' }).click();
    await expect(card.getByRole('status')).toHaveText(`${orgName} was rejected.`);
    await page.reload();
    await expect(page.getByText(orgName, { exact: true })).toHaveCount(0);
  });

  test('the answer is the same for an email that already has an account', async ({ page }) => {

    test.skip(!SEEDED, NEEDS_SEED);
    await page.goto('/sign-in');
    const answers: Record<string, unknown>[] = [];
    page.on('response', async (res) => {
      if (res.url().endsWith('/bff/auth/join') && res.request().method() === 'POST') answers.push({ status: res.status(), keys: Object.keys(await res.json()).sort() });
    });
    await fillJoinForm(page, { orgName: `E2E Join Existing ${RUN}`, email: ORG_ADMIN, password: `Field-check ${randomUUID()}` });
    await expect(page.getByRole('heading', { level: 2, name: 'Enter the code we emailed' })).toBeVisible();
    // No code is mailed for a known address (its owner gets a notice instead), so any code fails.
    await page.getByLabel('Digit 1').fill('123456');
    await page.getByRole('button', { name: 'Send request to join' }).click();
    await expect(page.locator('#join-code-error')).toBeVisible();
    await expect(page).toHaveURL(/\/sign-in$/);

    await page.getByRole('button', { name: 'Change the details or get a new code' }).click();
    await page.getByRole('region', { name: /not on Rana yet/ }).getByLabel('Work email').fill(`e2e-join-${RUN}-b@example.org`);
    await page.getByRole('region', { name: /not on Rana yet/ }).getByRole('button', { name: 'Send request to join' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Enter the code we emailed' })).toBeVisible();
    await expect.poll(() => answers.length).toBe(2);
    expect(answers[0]).toEqual(answers[1]);
  });
});
