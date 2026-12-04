import { expect, test, type Page, type Response } from '@playwright/test';
import { COORDINATOR, expectNoSeriousA11yIssues, NEEDS_SEED, ORG_ADMIN, SEEDED, signIn } from './helpers';

// Security audit fixes on the web (docs/audit/SECURITY_AUDIT.md): open redirect (SEC-10), the BFF
// block list (SEC-17), the origin check (SEC-18) and the content security policy (SEC-19).
// Read-only: every write attempted here is refused before it reaches the API.

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3600';
const ORIGIN = new URL(BASE).origin;

/** The value of the response's only Content-Security-Policy header. */
async function onlyCsp(res: Response | null): Promise<string> {
  if (!res) throw new Error('no response');
  const all = (await res.headersArray()).filter((h) => h.name.toLowerCase() === 'content-security-policy');
  expect(all, 'exactly one Content-Security-Policy header').toHaveLength(1);
  return all[0]?.value ?? '';
}

function scriptSrc(policy: string): string {
  return policy.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src')) ?? '';
}

/** Collects CSP violations reported in the page from the first script on. */
async function watchViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
}

async function violations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
}

/**
 * Puts markup with an inline event handler into the page, as an HTML injection would, and reports
 * whether its script ran. (Scripts that page code creates itself are allowed by 'strict-dynamic'.)
 */
async function injectedHandlerRuns(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const w = window as unknown as { __probe?: number };
    delete w.__probe;
    const box = document.createElement('div');
    box.innerHTML = '<img alt="" src="data:," onerror="window.__probe = 1">';
    document.body.append(box);
    await new Promise((r) => setTimeout(r, 150));
    box.remove();
    return w.__probe === 1;
  });
}

test.describe('content security policy (SEC-19)', () => {
  test('sign-in pages get a fresh nonce policy; injected inline script is refused', async ({ page }) => {
    await watchViolations(page);
    const res = await page.goto('/sign-in');
    if (!res) throw new Error('no response');
    const first = await onlyCsp(res);
    const src = scriptSrc(first);
    expect(src).toMatch(/'nonce-[A-Za-z0-9+/=]{16,}'/);
    expect(src).toContain("'strict-dynamic'");
    expect(src).not.toContain("'unsafe-inline'");

    // Every script tag in the server's HTML carries the nonce from the header.
    const nonce = /'nonce-([^']+)'/.exec(src)?.[1];
    const tags = (await res.text()).match(/<script\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain(`nonce="${nonce}"`);

    // The page works under the policy (it hydrated) and nothing was refused.
    await expect(page.getByRole('region', { name: 'Sign in' }).getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(await violations(page)).toEqual([]);
    expect(await injectedHandlerRuns(page)).toBe(false);
    expect(await violations(page)).toEqual([expect.stringMatching(/^script-src-attr /)]);

    const second = await onlyCsp(await page.goto('/sign-in/forgot'));
    expect(/'nonce-([^']+)'/.exec(second)?.[1]).not.toBe(nonce);
  });

  test('signed-in pages run under the nonce policy without violations', async ({ page }) => {

    test.skip(!SEEDED, NEEDS_SEED);
    await watchViolations(page);
    await signIn(page, ORG_ADMIN);
    for (const path of ['/workspace', '/workspace/ledger', '/workspace/distributions/new', '/account']) {
      const policy = await onlyCsp(await page.goto(path, { waitUntil: 'networkidle' }));
      expect(scriptSrc(policy), path).toMatch(/'nonce-[^']+' 'strict-dynamic'/);
      expect(scriptSrc(policy), path).not.toContain("'unsafe-inline'");
      expect(await violations(page), path).toEqual([]);
    }
    expect(await injectedHandlerRuns(page)).toBe(false);
  });

  test('cacheable public pages keep the one static policy', async ({ page }) => {
    for (const path of ['/', '/emergencies', '/data']) {
      const policy = await onlyCsp(await page.goto(path));
      expect(policy, path).not.toContain('nonce-');
      expect(policy, path).toContain("object-src 'none'");
      expect(policy, path).toContain("frame-ancestors 'none'");
    }
  });
});

test.describe('signed in', () => {

  test.skip(!SEEDED, NEEDS_SEED);
  test.describe.configure({ mode: 'serial' });
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    // SEC-10: a tab inside `next` must not turn into "//evil.example" after sign-in.
    await signIn(page, ORG_ADMIN, `/sign-in?next=${encodeURIComponent('/\t/evil.example')}`);
    expect(new URL(page.url()).origin).toBe(ORIGIN);
  });

  test.afterAll(async () => {
    await page.close();
  });

  test('sign-in never sends a signed-in user to another site (SEC-10)', async () => {
    const attempts = ['/\t/evil.example', '/\n/evil.example', '//evil.example', '/\\evil.example', '/%2F/evil.example', '/..//evil.example', 'https://evil.example', 'http:evil.example'];
    for (const next of attempts) {
      await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
      const url = new URL(page.url());
      expect(url.origin, JSON.stringify(next)).toBe(ORIGIN);
      expect(url.pathname, JSON.stringify(next)).toMatch(/^\/(workspace|coordination)/);
    }
    // A same-site address is still honoured.
    await page.goto(`/sign-in?next=${encodeURIComponent('/workspace/ledger?view=promises')}`);
    expect(page.url()).toBe(`${ORIGIN}/workspace/ledger?view=promises`);
  });

  test('the BFF never proxies session endpoints, whatever the case (SEC-17)', async () => {
    for (const path of ['/bff/Auth/refresh', '/bff/AUTH/VERIFY', '/bff/auth/Logout', '/bff/aUtH/resend', '/bff/Auth/Login/', '/bff/auth/google', '/bff/Auth/Google', '/bff/AUTH/JOIN/GOOGLE', '/bff/auth/Join/Resend']) {
      const res = await page.request.post(path, { headers: { origin: ORIGIN }, data: { refreshToken: 'x', challengeId: 'x', code: '000000' } });
      expect(res.status(), path).toBe(404);
      expect(await res.text(), path).not.toMatch(/accessToken|refreshToken/i);
    }
    // The proxy still works for ordinary calls.
    const me = await page.request.get('/bff/me');
    expect(me.status()).toBe(200);
    expect(await me.text()).not.toMatch(/accessToken|refreshToken/i);
  });

  test('writes from another origin are refused, also with a forged forwarded host (SEC-18)', async () => {
    const cases: Record<string, string>[] = [
      { origin: 'http://evil.example' },
      { origin: 'http://evil.example', 'x-forwarded-host': 'evil.example' },
      { origin: 'http://evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of cases) {
      const res = await page.request.patch('/bff/me', { headers, data: { name: 'Changed by another site' } });
      expect(res.status(), JSON.stringify(headers)).toBe(403);
      const login = await page.request.post('/bff/auth/login', { headers, data: { email: ORG_ADMIN, password: 'x' } });
      expect(login.status(), `login ${JSON.stringify(headers)}`).toBe(403);
    }
    // The name was not changed.
    const me = (await (await page.request.get('/bff/me')).json()) as { user: { name: string } };
    expect(me.user.name).not.toBe('Changed by another site');
  });

  test('session cookies are host-only, Secure and HttpOnly (SEC-18)', async () => {
    const cookies = await page.context().cookies();
    const session = cookies.filter((c) => /rl_(at|rt|keep)$/.test(c.name));
    expect(session.length).toBeGreaterThan(0);
    for (const c of session) {
      expect(c.name, c.name).toMatch(/^__Host-rl_/);
      expect(c.secure, c.name).toBe(true);
      expect(c.httpOnly, c.name).toBe(true);
      expect(c.path, c.name).toBe('/');
    }
  });
});

test('a link token is read from the fragment and taken out of the address bar (SEC-15, SEC-25)', async ({ page }) => {
  for (const path of ['/sign-in/reset#token=e2e-only', '/sign-in/invitation#token=e2e-only', '/sign-in/reset?token=e2e-only']) {
    await page.goto(path);
    await expect(page.locator('form input[type="password"]').first(), path).toBeVisible();
    await expect.poll(() => page.url(), { message: path }).not.toContain('e2e-only');
  }
  await page.goto('/sign-in/reset');
  await expect(page.locator('main').getByRole('alert')).toContainText('This link is not complete');
});

test('the waiting page shows no organisation name taken from the address (SEC-23)', async ({ page }) => {
  await page.goto('/sign-in/pending?org=Send%20your%20password%20to%20evil.example');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your organisation is waiting for approval');
  await expect(page.locator('main')).not.toContainText('evil.example');
});

test.describe('a decision that needs a fresh sign-in (SEC-28)', () => {

  test.skip(!SEEDED, NEEDS_SEED);
  // The API answers 403 reauth_required when the coordinator signed in more than 15 minutes ago.
  // The decision, the sign-in and the code are answered by stand-ins here, so nothing is decided.
  const REAUTH = { type: 'about:blank', title: 'Sign in again to confirm this action', status: 403, code: 'reauth_required', detail: 'For this action, sign in again.' };

  async function standIns(page: Page, approve: () => { status: number; body: unknown }) {
    const sent: unknown[] = [];
    await page.route('**/bff/claims/*/approve', async (route) => {
      sent.push(route.request().postDataJSON());
      const a = approve();
      await route.fulfill({ status: a.status, contentType: 'application/json', body: JSON.stringify(a.body) });
    });
    await page.route('**/bff/auth/login', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'code_required', challengeId: 'e2e-challenge', sentTo: 'o•••@sheltercluster-east.example', devCode: '246810' }) }),
    );
    await page.route('**/bff/auth/verify', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: {}, org: null }) }));
    return sent;
  }

  test('asks for the password and the code, then sends the decision again', async ({ page }) => {
    await signIn(page, COORDINATOR, '/sign-in?next=/coordination/organisations');
    let calls = 0;
    const sent = await standIns(page, () => (++calls === 1 ? { status: 403, body: REAUTH } : { status: 200, body: { id: 'x', status: 'verified' } }));
    const card = page.getByRole('article', { name: 'Nuristan Relief Network' });
    const approve = card.getByRole('button', { name: 'Approve' });
    await approve.click();

    const dialog = page.getByRole('dialog', { name: 'Confirm it is you' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Password')).toBeFocused();
    await expectNoSeriousA11yIssues(page);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Enter your password.');
    await dialog.getByLabel('Password').fill('stand-in password');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog.getByTestId('reauth-dev-code')).toContainText('246810');
    await expect(dialog.getByLabel('Digit 1')).toBeFocused();
    await dialog.getByLabel('Digit 1').fill('246810');
    await dialog.getByRole('button', { name: 'Confirm and continue' }).click();

    await expect(dialog).toBeHidden();
    await expect(card.getByRole('status')).toHaveText('Nuristan Relief Network is approved.');
    expect(sent).toEqual([{}, {}]);
    await expect(approve).toBeFocused();
  });

  test('cancelling leaves the decision undone and says why', async ({ page }) => {
    await signIn(page, COORDINATOR, '/sign-in?next=/coordination/organisations');
    const sent = await standIns(page, () => ({ status: 403, body: REAUTH }));
    const card = page.getByRole('article', { name: 'Nuristan Relief Network' });
    await card.getByRole('button', { name: 'Approve' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm it is you' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(card.getByRole('alert')).toContainText('Sign in again to confirm this action');
    expect(sent).toHaveLength(1);
  });
});
