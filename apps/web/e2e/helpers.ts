import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';

// Seeded demo accounts (apps/api/README.md). Emails only; the password is read at run time.
// Since 22 Nov 2026 the development database holds real data only (no users, deliveries or
// promises), so these accounts exist only in a database loaded with the API's demo seed, such as
// the API e2e test database. Flows that sign in with them run only with E2E_SEEDED=1, against a web
// (E2E_BASE_URL) whose API uses such a database; otherwise they are skipped with NEEDS_SEED.
// The API allows 10 sign-ins per account per hour, and the HKRC and Shelter Cluster accounts are shared
// with the phone builds' live tests, so the flows use an organisation admin nobody else tests with
// (Global Shelter Partnership also delivers in Noorgal); only the screenshot run signs in as the people
// on the boards (Farida Noori, Nasrin Ahmadzai).
/** True when the web under test talks to an API whose database has the demo seed (see above). */
export const SEEDED = process.env.E2E_SEEDED === '1';
/** Tests that create users or organisations skip with this unless E2E_SEEDED=1: never against the development API (:4600). */
export const WRITES = 'Creates users or organisations; runs only with E2E_SEEDED=1 (pnpm test:e2e:seeded) against a demo-seeded API, never the development API.';
export const NEEDS_SEED =
  'Needs the seeded demo accounts. The development database is real-only since 22 Nov 2026; run against an API on a demo-seeded database (the API e2e test database) with E2E_SEEDED=1.';
export const ORG_ADMIN = 't.okafor@globalshelter.example';
export const COORDINATOR = 'omid.rahmani@sheltercluster-east.example';
export const ADMIN = 'admin@relief-ledger.example';
export const BOARD_ORG_ADMIN = 'farida.noori@hkrc.example';
export const BOARD_COORDINATOR = 'nasrin.ahmadzai@sheltercluster-east.example';

/** The shared seed password, read from apps/api/.env (SEED_PASSWORD) at run time; never stored here. */
export function seedPassword(): string {
  if (process.env.E2E_PASSWORD) return process.env.E2E_PASSWORD;
  const envFile = fileURLToPath(new URL('../../api/.env', import.meta.url));
  const line = readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('SEED_PASSWORD='));
  const value = line?.slice('SEED_PASSWORD='.length).trim().replace(/^"(.*)"$/, '$1');
  if (!value) throw new Error('SEED_PASSWORD is not set in apps/api/.env');
  return value;
}

/**
 * Sessions reused within one run. The API allows 10 sign-in codes per account per hour (SEC-5), and
 * the seeded accounts are shared with the phone builds' live tests, so each account signs in once per
 * run. A session is reused for 10 minutes: inside the 15-minute access token, so no refresh rotates
 * the refresh token another test still holds.
 */
const sessions = new Map<string, { cookies: Awaited<ReturnType<BrowserContext['cookies']>>; at: number }>();
const REUSE_MS = 10 * 60_000;
const SIGNED_IN = (url: URL) => /^\/(workspace|coordination|account|notifications)(\/|$)/.test(url.pathname);

/**
 * Two-step sign-in through the UI. The code is read from the code screen when the API shows development
 * codes, otherwise from the API's development mail folder (see shownOrMailedCode).
 * `startPath` may carry a `next` address; the sign-in ends on a signed-in page either way.
 * A session from earlier in the run is reused unless `fresh` asks for the real flow.
 */
export async function signIn(page: Page, email: string, startPath = '/sign-in', opts: { fresh?: boolean } = {}): Promise<void> {
  const cached = sessions.get(email);
  if (!opts.fresh && cached && Date.now() - cached.at < REUSE_MS) {
    await page.context().addCookies(cached.cookies);
    // Signed in, the sign-in page forwards to `next` (or the home of the role).
    await page.goto(startPath);
    await page.waitForURL(SIGNED_IN);
    return;
  }
  await page.goto(startPath);
  // The join form on the same page also has a "Work email" field.
  const form = page.getByRole('region', { name: 'Sign in' });
  await form.getByLabel('Work email').fill(email);
  await form.getByLabel('Password', { exact: true }).fill(seedPassword());
  const since = Date.now();
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('Digit 1')).toBeVisible();
  const code = await shownOrMailedCode(page, 'dev-code', email, since);
  await page.getByLabel('Digit 1').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(SIGNED_IN);
  sessions.set(email, { cookies: await page.context().cookies(), at: Date.now() });
}

/** No serious or critical WCAG 2.2 A/AA violations on the page as it is now. */
export async function expectNoSeriousA11yIssues(page: Page): Promise<void> {
  const summary = await seriousA11yIssues(page);
  expect(summary, summary.join('\n')).toEqual([]);
}

/** Serious and critical WCAG 2.2 A/AA violations on the page, one line per rule. */
export async function seriousA11yIssues(page: Page): Promise<string[]> {
  const results = await analyze(page);
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  return serious.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} × ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Runs axe once the page has settled. In `next dev` the first visit to a route can trigger a
 * hot reload while axe runs ("Execution context was destroyed"); that run is repeated once.
 */
async function analyze(page: Page) {
  await page.waitForLoadState('networkidle');
  try {
    return await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  } catch (err) {
    if (!String(err).includes('Execution context was destroyed')) throw err;
    await page.waitForLoadState('networkidle');
    return new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  }
}

/** A date string (YYYY-MM-DD) some days after today. */
export function daysFromToday(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Development mail folder of the local API. Mail to reserved test domains (example.org, .example) lands
 * here instead of being sent, whether the API mails through SMTP or writes files.
 */
const DEV_MAIL_DIR = process.env.E2E_DEV_MAIL_DIR ?? fileURLToPath(new URL('../../api/storage/dev-mail', import.meta.url));
const CODE_WAIT_MS = 10_000;

function newestMailedCode(email: string, since: number): string | null {
  let files: string[];
  try {
    files = readdirSync(DEV_MAIL_DIR).map((f) => path.join(DEV_MAIL_DIR, f));
  } catch {
    return null;
  }
  const recent = files.filter((f) => statSync(f).mtimeMs >= since).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const file of recent) {
    const text = readFileSync(file, 'utf8');
    if (!text.toLowerCase().startsWith(`to: ${email.toLowerCase()}\n`)) continue;
    const match = /\b(\d{6})\b/.exec(text);
    if (match) return match[1]!;
  }
  return null;
}

function newestMailedLink(email: string, since: number, pathPrefix: string): string | null {
  let files: string[];
  try {
    files = readdirSync(DEV_MAIL_DIR).map((f) => path.join(DEV_MAIL_DIR, f));
  } catch {
    return null;
  }
  const recent = files.filter((f) => statSync(f).mtimeMs >= since).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const file of recent) {
    const text = readFileSync(file, 'utf8');
    if (!text.toLowerCase().startsWith(`to: ${email.toLowerCase()}\n`)) continue;
    for (const m of text.matchAll(/https?:\/\/\S+/g)) {
      const url = new URL(m[0]);
      if (`${url.pathname}${url.hash}`.startsWith(pathPrefix)) return `${url.pathname}${url.search}${url.hash}`;
    }
  }
  return null;
}

/**
 * The newest link mailed to `email` after `since` whose path (and fragment) starts with `pathPrefix`,
 * read from the API's development mail folder. Returned without the host, so a run against another
 * web address than the API's WEB_BASE_URL opens it on the site under test.
 */
export async function mailedLink(email: string, since: number, pathPrefix: string): Promise<string> {
  let link: string | null = null;
  await expect
    .poll(() => (link = newestMailedLink(email, since, pathPrefix)), { timeout: CODE_WAIT_MS, message: `no ${pathPrefix} link mailed to ${email}` })
    .not.toBeNull();
  return link!;
}

/**
 * A 6-digit code mailed to `email` after `since`: shown on the page (test id `testId`) when the API
 * exposes development codes, otherwise read from the API's development mail folder.
 */
export async function shownOrMailedCode(page: Page, testId: string, email: string, since: number): Promise<string> {
  const shown = page.getByTestId(testId);
  if (await shown.isVisible()) {
    const code = ((await shown.textContent()) ?? '').replace(/\D/g, '').slice(-6);
    expect(code).toHaveLength(6);
    return code;
  }
  let code: string | null = null;
  await expect.poll(() => (code = newestMailedCode(email, since)), { timeout: CODE_WAIT_MS, message: `no code mailed to ${email}` }).not.toBeNull();
  return code!;
}
