import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cleanJoinRun } from './db-cleanup';
import { mailedLink, NEEDS_SEED, ORG_ADMIN, SEEDED, shownOrMailedCode, signIn, WRITES } from './helpers';
import { apiHasJoinCode, apiHasPath, fillJoinForm, joinCode } from './join-helpers';

// Every button on the sign-in and join pages (2026-11-21): join validation, the provinces picker,
// the join code with "Send a new code" after the countdown and the 10-minute expiry, the waiting page
// and sign out; sign in with a wrong password, "Use a different email", a wrong code with tries left,
// "Send a new code", "Trust this computer"; forgot password and the reset link; an invitation link;
// and the pause after five wrong codes. A run creates one applicant (and one invited member) with
// reserved example.org addresses, whose mail never leaves this computer (the API's development mail
// folder); afterAll deletes them again by the run id (e2e/db-cleanup.ts).
// The countdowns are real: two tests wait the API's 60 seconds before asking for a new code.

const RUN = Date.now().toString(36);
const STARTED = new Date(Date.now() - 5_000);
const EMAIL = `e2e-join-${RUN}-auth@example.org`;
const ORG = `E2E Join Auth ${RUN}`;
/** The API lets a new code be sent 60 seconds after the last one. */
const RESEND_WAIT_MS = 75_000;
let password = `Field-check ${randomUUID()}`;

const joinRegion = (page: Page) => page.getByRole('region', { name: /not on Rana yet/ });
const signInRegion = (page: Page) => page.getByRole('region', { name: 'Sign in' });
const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');

/** Password step to code step for `email`; returns the code that was mailed. */
async function passwordStep(page: Page, email: string, pw: string): Promise<string> {
  const form = signInRegion(page);
  await form.getByLabel('Work email').fill(email);
  await form.getByLabel('Password', { exact: true }).fill(pw);
  const since = Date.now();
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Enter the code we emailed' })).toBeVisible();
  return shownOrMailedCode(page, 'dev-code', email, since);
}

async function signOutFromPending(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL((url) => url.pathname === '/');
}

test.describe('sign-in and join buttons', () => {
  test.skip(!SEEDED, WRITES);
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async () => {
    test.skip(!(await apiHasJoinCode()), 'The running API has no join code step yet');
  });

  test.afterAll(() => {
    if (SEEDED) cleanJoinRun(RUN, ORG_ADMIN, STARTED);
  });

  test('join: validation, the provinces picker, a new code after the countdown, then the waiting page', async ({ page }) => {
    test.skip(!(await apiHasPath('/auth/join/resend')), 'The running API cannot send a new join code yet');
    test.setTimeout(240_000);
    await page.goto('/sign-in');
    const join = joinRegion(page);

    // An empty form: every rule says what to fix and the first field gets focus.
    await join.getByRole('button', { name: 'Send request to join' }).click();
    await expect(join.getByText('Enter the registered name')).toBeVisible();
    await expect(join.getByText('Choose at least one province')).toBeVisible();
    await expect(join.getByText('Confirm what will be public')).toBeVisible();
    await expect(join.getByLabel('Organisation name (as registered)')).toBeFocused();

    // The provinces picker: choose two, take one away, close with Escape.
    await join.locator('#j-prov').click();
    await join.getByRole('checkbox', { name: 'Kunar', exact: true }).check();
    await join.getByRole('checkbox', { name: 'Nangarhar', exact: true }).check();
    await expect(join.locator('#j-prov')).toHaveText('Kunar, Nangarhar');
    await join.getByRole('checkbox', { name: 'Nangarhar', exact: true }).uncheck();
    await page.keyboard.press('Escape');
    await expect(join.locator('#j-prov')).toHaveText('Kunar');

    await join.getByLabel('Organisation name (as registered)').fill(ORG);
    await join.getByLabel('Your name').fill('E2E Applicant');
    await join.getByLabel('Work email').fill(EMAIL);
    await join.getByLabel('Choose a password').fill(password);
    await join.getByRole('checkbox', { name: /Everything we report/ }).check();
    const since = Date.now();
    await join.getByRole('button', { name: 'Send request to join' }).click();

    await expect(page.getByRole('heading', { level: 2, name: 'Enter the code we emailed' })).toBeVisible();
    await expect(page.getByText(/No email\? Send a new code in [01]:\d\d/)).toBeVisible();
    const first = await joinCode(page, EMAIL, since);

    // A wrong code: the API says how many tries are left.
    await page.getByLabel('Digit 1').fill(wrongCode(first));
    await page.getByRole('button', { name: 'Send request to join' }).click();
    await expect(page.locator('#join-code-error')).toContainText('tries left');

    // After the countdown, a new code; the first one stops working.
    const resend = page.getByRole('button', { name: 'Send a new code' });
    await expect(resend).toBeVisible({ timeout: RESEND_WAIT_MS });
    const resentAt = Date.now();
    await resend.click();
    await expect(page.getByText(/No email\? Send a new code in [01]:\d\d/)).toBeVisible();
    const second = await joinCode(page, EMAIL, resentAt);
    expect(second).not.toBe(first);
    await page.getByLabel('Digit 1').fill(first);
    await page.getByRole('button', { name: 'Send request to join' }).click();
    await expect(page.locator('#join-code-error')).toContainText('not right');
    await page.getByLabel('Digit 1').fill(second);
    await page.getByRole('button', { name: 'Send request to join' }).click();

    await page.waitForURL(/\/sign-in\/pending/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${ORG} is waiting for approval`);
    await signOutFromPending(page);
  });

  test('join: a code older than 10 minutes says so and "Start again" keeps the answers', async ({ page }) => {
    await page.clock.install();
    await page.goto('/sign-in');
    const orgName = `E2E Join Expired ${RUN}`;
    await fillJoinForm(page, { orgName, email: `e2e-join-${RUN}-exp@example.org`, password: `Field-check ${randomUUID()}` });
    await expect(page.getByRole('heading', { level: 2, name: 'Enter the code we emailed' })).toBeVisible();

    await page.clock.fastForward('10:01');
    await expect(page.locator('#join-code-error')).toHaveText('This code has expired. Start again to get a new one; your answers are kept.');
    await expect(page.getByRole('button', { name: 'Send a new code' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send request to join' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Start again' }).click();
    await expect(joinRegion(page).getByLabel('Organisation name (as registered)')).toHaveValue(orgName);

    // "Change the details or get a new code" also goes back to the filled-in form.
    await joinRegion(page).getByRole('button', { name: 'Send request to join' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Enter the code we emailed' })).toBeVisible();
    await page.getByRole('button', { name: 'Change the details or get a new code' }).click();
    await expect(joinRegion(page).getByLabel('Organisation name (as registered)')).toHaveValue(orgName);
  });

  test('sign in: wrong password, "Use a different email", a wrong code, a new code after the countdown, "Trust this computer"', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/sign-in');
    const form = signInRegion(page);
    await form.getByLabel('Work email').fill(EMAIL);
    await form.getByLabel('Password', { exact: true }).fill('not the password at all');
    await form.getByRole('button', { name: 'Continue' }).click();
    await expect(form.getByText('That email and password do not match')).toBeVisible();

    await passwordStep(page, EMAIL, password);
    await expect(page.getByText(/No email\? Send a new code in [01]:\d\d/)).toBeVisible();
    await page.getByRole('button', { name: 'Use a different email' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();

    const code = await passwordStep(page, EMAIL, password);
    await page.getByLabel('Digit 1').fill(wrongCode(code));
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('#code-error')).toHaveText('That code is not right. 4 tries left.');

    const resend = page.getByRole('button', { name: 'Send a new code' });
    await expect(resend).toBeVisible({ timeout: RESEND_WAIT_MS });
    const resentAt = Date.now();
    await resend.click();
    await expect(page.getByText(/No email\? Send a new code in [01]:\d\d/)).toBeVisible();
    await expect(page.locator('#code-error')).toHaveCount(0);
    const fresh = await shownOrMailedCode(page, 'dev-code', EMAIL, resentAt);

    await page.getByLabel('Trust this computer for 30 days').check();
    await page.getByLabel('Digit 1').fill(fresh);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(/\/sign-in\/pending/);
    // "Trust this computer": the session cookie lives 30 days instead of ending with the browser.
    const refresh = (await page.context().cookies()).find((c) => /rl_rt$/.test(c.name));
    expect(refresh?.expires ?? -1).toBeGreaterThan(Date.now() / 1000 + 29 * 86_400);
    await signOutFromPending(page);
  });

  test('forgot password: the emailed link sets a new password, which then signs in', async ({ page }) => {
    await page.goto('/sign-in');
    await signInRegion(page).getByRole('link', { name: 'Forgot password' }).click();
    await page.waitForURL(/\/sign-in\/forgot/);
    const since = Date.now();
    await page.getByLabel('Work email').fill(EMAIL);
    await page.getByRole('button', { name: 'Email me a link' }).click();
    await expect(page.getByRole('status')).toContainText('the link is on its way');

    await page.goto(await mailedLink(EMAIL, since, '/sign-in/reset#token='));
    password = `Field-check ${randomUUID()}`;
    await page.getByLabel('New password').fill(password);
    await page.getByLabel('Type it again').fill(password);
    await page.getByRole('button', { name: 'Save and sign in' }).click();
    await page.waitForURL(/\/sign-in\?notice=reset/);
    await expect(page.getByText('Your password is changed. Sign in with the new one.')).toBeVisible();

    const code = await passwordStep(page, EMAIL, password);
    await page.getByLabel('Digit 1').fill(code);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(/\/sign-in\/pending/);
    await signOutFromPending(page);
  });

  test('an invitation link creates the account, which then signs in', async ({ page, browser }) => {

    test.skip(!SEEDED, NEEDS_SEED);
    const invitee = `e2e-join-${RUN}-inv@example.org`;
    await signIn(page, ORG_ADMIN, '/sign-in?next=/account');
    await page.waitForURL(/\/account/);
    const invite = page.getByRole('form', { name: 'Invite someone' });
    await invite.getByLabel('Work email').fill(invitee);
    await invite.getByLabel('Full name').fill('E2E Invitee');
    const since = Date.now();
    await invite.getByRole('button', { name: 'Send invitation' }).click();
    await expect(invite.getByRole('status')).toHaveText(`Invitation sent to ${invitee}.`);
    const link = await mailedLink(invitee, since, '/sign-in/invitation#token=');

    // The invitee opens the link in their own browser.
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const other = await context.newPage();
      await other.goto(link);
      const pw = `Field-check ${randomUUID()}`;
      await other.getByLabel('Your name').fill('E2E Invitee');
      await other.getByLabel('New password').fill(pw);
      await other.getByLabel('Type it again').fill(pw);
      await other.getByRole('button', { name: 'Create my account' }).click();
      await other.waitForURL(/\/sign-in\?notice=invited/);
      await expect(other.getByText('Your account is ready. Sign in to continue.')).toBeVisible();
      const code = await passwordStep(other, invitee, pw);
      await other.getByLabel('Digit 1').fill(code);
      await other.getByRole('button', { name: 'Sign in', exact: true }).click();
      await other.waitForURL(/\/workspace/);
    } finally {
      await context.close();
    }
  });

  test('five wrong codes pause sign-in', async ({ page }) => {
    await page.goto('/sign-in');
    const code = await passwordStep(page, EMAIL, password);
    for (let left = 4; left >= 1; left--) {
      await page.getByLabel('Digit 1').fill(wrongCode(code));
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.locator('#code-error')).toHaveText(`That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
    }
    await page.getByLabel('Digit 1').fill(wrongCode(code));
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('#code-error')).toContainText('paused');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  });
});
