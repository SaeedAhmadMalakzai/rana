import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cleanJoinRun } from './db-cleanup';
import { startFakeGoogle, type FakeGoogle } from './fake-google';
import { ORG_ADMIN, SEEDED, WRITES } from './helpers';
import { apiHasPath, joinAsApplicant } from './join-helpers';

// "Continue with Google" (2026-11-21). The first group runs against any web: the buttons appear only
// when the server has the Google client settings, /bff/auth/google/start sends the browser to Google
// with PKCE, state and nonce, and the callback refuses an attempt this browser did not start.
// The second group needs a stand-in for Google (e2e/fake-google.ts) on E2E_GOOGLE_FAKE_PORT, with the
// web started with GOOGLE_AUTH_URL / GOOGLE_TOKEN_URL and the API with GOOGLE_JWKS_URL pointing at it
// and the same GOOGLE_CLIENT_ID as E2E_GOOGLE_CLIENT_ID (development servers only); it is skipped
// otherwise. Accounts it creates use reserved example.org addresses and are deleted in afterAll.

const RUN = Date.now().toString(36);
const STARTED = new Date(Date.now() - 5_000);
const FAKE_PORT = Number(process.env.E2E_GOOGLE_FAKE_PORT ?? 0);
const FAKE_CLIENT_ID = process.env.E2E_GOOGLE_CLIENT_ID ?? 'e2e-fake-client.apps.googleusercontent.com';

const googleButtons = (page: Page) => page.getByRole('link', { name: 'Continue with Google' });

/** Where /bff/auth/google/start sends the browser, without following it. */
async function startLocation(page: Page, query = ''): Promise<URL> {
  const res = await page.request.get(`/bff/auth/google/start${query}`, { maxRedirects: 0 });
  expect(res.status()).toBe(303);
  return new URL(res.headers().location!);
}

test.describe('Continue with Google: the flow this site controls', () => {
  test('the buttons show only when Google is set up, and start the flow with PKCE, state and nonce', async ({ page }) => {
    await page.goto('/sign-in');
    const location = await startLocation(page);
    if (location.pathname === '/sign-in') {
      // Not set up on this server: no buttons, and the start address says so.
      expect(location.search).toBe('?google=off');
      await expect(googleButtons(page)).toHaveCount(0);
      await page.goto('/sign-in?google=off');
      await expect(page.getByTestId('google-notice')).toHaveText('Signing in with Google is not available here. Sign in with your password.');
      return;
    }
    // One on the sign-in column, one on the join column, both plain links to the BFF.
    await expect(googleButtons(page)).toHaveCount(2);
    await expect(googleButtons(page).first()).toHaveAttribute('href', '/bff/auth/google/start');
    const q = location.searchParams;
    expect(q.get('response_type')).toBe('code');
    expect(q.get('scope')).toBe('openid email profile');
    expect(q.get('code_challenge_method')).toBe('S256');
    for (const key of ['code_challenge', 'state', 'nonce']) expect(q.get(key)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get('redirect_uri')).toMatch(/\/bff\/auth\/google\/callback$/);
    expect(q.get('prompt')).toBe('select_account');
    expect(location.toString()).not.toMatch(/client_secret|code_verifier/);
    // The attempt is kept in an httpOnly cookie, never in the address.
    const flow = (await page.context().cookies()).find((c) => /rl_google$/.test(c.name));
    expect(flow?.httpOnly).toBe(true);
    expect(flow?.sameSite).toBe('Lax');
  });

  test('a callback this browser did not start, or one cancelled at Google, comes back with a notice', async ({ page }) => {
    await page.goto('/sign-in');
    const stray = await page.request.get('/bff/auth/google/callback?code=4%2Fmade-up&state=made-up', { maxRedirects: 0 });
    expect(stray.status()).toBe(303);
    const strayTo = new URL(stray.headers().location!);
    if (strayTo.search === '?google=off') return;
    expect(strayTo.search).toBe('?google=expired');

    // Started here, then "Cancel" on Google's account chooser.
    const state = (await startLocation(page)).searchParams.get('state')!;
    const cancelled = await page.request.get(`/bff/auth/google/callback?error=access_denied&state=${state}`, { maxRedirects: 0 });
    expect(new URL(cancelled.headers().location!).search).toBe('?google=cancelled');
    await page.goto('/sign-in?google=cancelled');
    await expect(page.getByTestId('google-notice')).toHaveText('Signing in with Google was cancelled. Try again, or sign in with your password.');
    // The attempt was used up: the same state cannot be replayed.
    const replay = await page.request.get(`/bff/auth/google/callback?code=4%2Fx&state=${state}`, { maxRedirects: 0 });
    expect(new URL(replay.headers().location!).search).toBe('?google=expired');
  });
});

test.describe('Continue with Google against a stand-in for Google', () => {
  test.skip(!SEEDED, WRITES);
  test.describe.configure({ mode: 'serial' });
  let google: FakeGoogle | null = null;
  const applicant = `e2e-join-${RUN}-g@example.org`;
  const sub = `e2e-${randomUUID()}`;

  test.beforeAll(async () => {
    if (!SEEDED || !FAKE_PORT || !(await apiHasPath('/auth/join/google'))) return;
    google = await startFakeGoogle(FAKE_PORT, FAKE_CLIENT_ID);
  });

  test.beforeEach(() => {
    test.skip(!google, 'Set E2E_GOOGLE_FAKE_PORT (and start the web and API against the stand-in) to run these');
  });

  test.afterAll(async () => {
    await google?.close();
    if (google) cleanJoinRun(RUN, ORG_ADMIN, STARTED);
  });

  test('a new email joins with Google: email locked, name filled in, no password, no code', async ({ page }) => {
    await page.goto('/sign-in');
    google!.next({ sub, email: applicant, name: 'E2E Google Applicant' });
    await googleButtons(page).first().click();
    await page.waitForURL(/\/sign-in\?google=join/);
    const join = page.getByRole('region', { name: /not on Rana yet/ });
    await expect(join.getByTestId('google-join-notice')).toContainText(`Google confirmed ${applicant}`);
    await expect(join.getByLabel('Work email')).toHaveValue(applicant);
    await expect(join.getByLabel('Work email')).not.toBeEditable();
    await expect(join.getByLabel('Your name')).toHaveValue('E2E Google Applicant');
    await expect(join.getByLabel('Choose a password')).toHaveCount(0);

    // "Use a different email" forgets Google's answer: the form asks for an email and a password again.
    await join.getByRole('button', { name: 'Use a different email' }).click();
    await expect(join.getByLabel('Choose a password')).toBeVisible();
    await expect(join.getByLabel('Work email')).toBeEditable();
    await expect(join.getByLabel('Work email')).toHaveValue('');

    // Again with Google, from the join column this time, and send the request.
    google!.next({ sub, email: applicant, name: 'E2E Google Applicant' });
    await join.getByRole('link', { name: 'Continue with Google' }).click();
    await page.waitForURL(/\/sign-in\?google=join/);
    await join.getByLabel('Organisation name (as registered)').fill(`E2E Join Google ${RUN}`);
    await join.locator('#j-prov').click();
    await join.getByRole('checkbox', { name: 'Kunar', exact: true }).check();
    await page.keyboard.press('Escape');
    await join.getByRole('checkbox', { name: /Everything we report/ }).check();
    await join.getByRole('button', { name: 'Send request to join' }).click();
    await page.waitForURL(/\/sign-in\/pending/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`E2E Join Google ${RUN} is waiting for approval`);
    const me = (await (await page.request.get('/bff/me')).json()) as { signIn?: { password: boolean; google: boolean } };
    expect(me.signIn).toEqual({ password: false, google: true });
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/');
  });

  test('the Google account signs in again; a password sign-in for it says how to get in', async ({ page }) => {
    await page.goto('/sign-in');
    const form = page.getByRole('region', { name: 'Sign in' });
    await form.getByLabel('Work email').fill(applicant);
    await form.getByLabel('Password', { exact: true }).fill(`Field-check ${randomUUID()}`);
    await form.getByRole('button', { name: 'Continue' }).click();
    await expect(form.getByText('That email and password do not match')).toBeVisible();
    await expect(form.getByText(/If you joined with Google, use Continue with Google/)).toBeVisible();

    // "Keep me signed in" travels through Google.
    await form.getByLabel(/Keep me signed in/).check();
    google!.next({ sub, email: applicant });
    await form.getByRole('link', { name: 'Continue with Google' }).click();
    await page.waitForURL(/\/sign-in\/pending/);
    const refresh = (await page.context().cookies()).find((c) => /rl_rt$/.test(c.name));
    expect(refresh?.expires ?? -1).toBeGreaterThan(Date.now() / 1000 + 29 * 86_400);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/');
  });

  test('an account made with a password is linked on its first Google sign-in, and only to that Google account', async ({ page }) => {
    const email = `e2e-join-${RUN}-pw@example.org`;
    await joinAsApplicant(page, { orgName: `E2E Join Linked ${RUN}`, email, password: `Field-check ${randomUUID()}` });
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/');

    await page.goto('/sign-in');
    google!.next({ sub: `e2e-${randomUUID()}`, email: email.toUpperCase() });
    await googleButtons(page).first().click();
    await page.waitForURL(/\/sign-in\/pending/);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/');

    await page.goto('/sign-in');
    google!.next({ sub: `e2e-${randomUUID()}`, email });
    await googleButtons(page).first().click();
    await page.waitForURL(/\/sign-in\?google=linked/);
    await expect(page.getByTestId('google-notice')).toContainText('linked to a different Google account');

    // Cancelled on the account chooser.
    google!.next('cancel');
    await googleButtons(page).first().click();
    await page.waitForURL(/\/sign-in\?google=cancelled/);
    await expect(page.getByTestId('google-notice')).toContainText('was cancelled');
  });
});
