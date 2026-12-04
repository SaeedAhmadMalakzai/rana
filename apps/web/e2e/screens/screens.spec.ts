import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, BOARD_COORDINATOR as COORDINATOR, BOARD_ORG_ADMIN as ORG_ADMIN, seriousA11yIssues, signIn } from '../helpers';

// Full-page screenshots of every route at the project's width (1440 or 390) into
// screenshots/<width>/, with an axe check of each page (serious and critical WCAG 2.2 A/AA issues
// fail the run; the list per page is written to screenshots/<width>/axe-<group>.json).
// Read-only: signs in, never submits a form.
const EMERGENCY = 'kunar-nangarhar-earthquake-2025';

const PUBLIC: [string, string][] = [
  ['W01-home', '/'],
  ['W26-emergencies', '/emergencies'],
  ['W02-emergency', `/emergencies/${EMERGENCY}`],
  ['W02-emergency-floods', '/emergencies/eastern-flash-floods-2025'],
  ['W03-district-in-emergency', `/emergencies/${EMERGENCY}/districts/AF1514`],
  ['W03-district-profile', '/districts/AF1514'],
  ['W27-organisations', '/organisations'],
  ['W04-organisation', '/organisations/hindu-kush-relief-committee'],
  ['W05-funding', '/funding'],
  ['W06-open-data', '/data'],
  ['W25-gap-map', '/map'],
  ['W18-search', '/search?q=noor'],
  ['W18-search-nothing', '/search?q=mazr+dara+gulistan'],
  ['W22-404', '/this-page-does-not-exist'],
  ['W07-sign-in', '/sign-in'],
  ['W20-forgot', '/sign-in/forgot'],
  ['W20-pending', '/sign-in/pending'],
  ['W20-reset', '/sign-in/reset?token=screenshot-only'],
  ['W20-invitation', '/sign-in/invitation?token=screenshot-only'],
  ['X-privacy', '/privacy'],
  ['X-account-delete', '/account/delete'],
];

const ORG: [string, string][] = [
  ['W08-workspace', '/workspace'],
  ['W09-pledge', '/workspace/pledges'],
  ['W10-report', '/workspace/distributions/new'],
  ['W11-bulk-upload', '/workspace/upload'],
  ['W12-ledger', '/workspace/ledger'],
  ['W12-ledger-promises', '/workspace/ledger?view=promises'],
  ['W19-notifications', '/notifications'],
  ['W21-account', '/account'],
  ['X-account-delete-signed-in', '/account/delete'],
];

const COORD: [string, string][] = [
  ['W15-verification', '/coordination/verification'],
  ['W14-assessments', '/coordination/assessments'],
  ['W17-registry', '/coordination/organisations'],
  ['W16-items', '/coordination/items'],
  ['W16-items-new', '/coordination/items?item=new'],
  ['W13-declare', '/coordination/emergencies/new'],
];

// No board: the platform administrator's list of account deletion requests (WEB-14).
const ADMIN_PAGES: [string, string][] = [['X-deletion-requests', '/coordination/deletion-requests']];

function outDir(width: string): string {
  const dir = fileURLToPath(new URL(`../../screenshots/${width}`, import.meta.url));
  mkdirSync(dir, { recursive: true });
  return dir;
}

function recorder(dir: string, group: string, page: Page) {
  const report: Record<string, string[]> = {};
  // Uncaught errors in the browser fail the page too.
  let errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 200)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`);
  });
  return {
    async shoot(name: string, path: string): Promise<void> {
      errors = [];
      const res = await page.goto(path, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
      // A 404 page logs its own status as a failed resource; that is the expected answer.
      const status = res?.status();
      const browserErrors = errors.filter((e) => !(status === 404 && e.includes('status of 404')));
      const issues = [...(await seriousA11yIssues(page)), ...browserErrors];
      report[`${name} ${path} (${status ?? '?'})`] = issues;
      expect.soft(issues, `${name} ${path}\n${issues.join('\n')}`).toEqual([]);
    },
    save(): void {
      writeFileSync(`${dir}/axe-${group}.json`, JSON.stringify(report, null, 2) + '\n');
    },
  };
}

test('public pages', async ({ page }, info) => {
  const rec = recorder(outDir(info.project.name), 'public', page);
  for (const [name, path] of PUBLIC) await rec.shoot(name, path);
  // W23: the phone menu open.
  if (info.project.name === '390') {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.screenshot({ path: `${outDir(info.project.name)}/W23-phone-menu.png` });
  }
  rec.save();
});

test('organisation workspace', async ({ page }, info) => {
  const rec = recorder(outDir(info.project.name), 'org', page);
  await signIn(page, ORG_ADMIN);
  for (const [name, path] of ORG) await rec.shoot(name, path);
  // W24: the newest entry of this organisation.
  const res = await page.request.get('/bff/distributions?mine=true&limit=1');
  const first = ((await res.json()) as { items: { id: string }[] }).items[0];
  if (first) await rec.shoot('W24-distribution-detail', `/workspace/ledger/${first.id}`);
  rec.save();
});

test('coordination', async ({ page }, info) => {
  const rec = recorder(outDir(info.project.name), 'coord', page);
  await signIn(page, COORDINATOR);
  for (const [name, path] of COORD) await rec.shoot(name, path);
  // W15 with an entry open, W14 with an assessment open, W16 with an item open.
  const queue = await page.request.get(`/bff/verification/queue?emergency=${EMERGENCY}&status=submitted&limit=1`);
  const entry = queue.ok() ? ((await queue.json()) as { items?: { id: string }[] }).items?.[0] : undefined;
  if (entry) await rec.shoot('W15-verification-entry', `/coordination/verification?emergency=${EMERGENCY}&entry=${entry.id}`);
  const items = await page.request.get('/v1/items');
  const item = items.ok() ? ((await items.json()) as { items?: { code: string }[] }).items?.[0] : undefined;
  if (item) await rec.shoot('W16-item-detail', `/coordination/items?item=${item.code}`);
  rec.save();
});

test('platform administration', async ({ page }, info) => {
  const rec = recorder(outDir(info.project.name), 'admin', page);
  await signIn(page, ADMIN);
  for (const [name, path] of ADMIN_PAGES) await rec.shoot(name, path);
  rec.save();
});
