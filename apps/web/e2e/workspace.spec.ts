import { expect, test, type Browser } from '@playwright/test';
import { COORDINATOR, daysFromToday, expectNoSeriousA11yIssues, NEEDS_SEED, ORG_ADMIN, SEEDED, signIn } from './helpers';

// One organisation reports a distribution and makes a promise; a coordinator then verifies the
// distribution. Each run adds one small entry and one promise to the development ledger.
test.describe.serial('organisation and coordinator flows', () => {
  test.skip(!SEEDED, NEEDS_SEED);
  let created: { id: string; reference: string; emergency: string } | null = null;

  async function orgPage(browser: Browser, fresh = false) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signIn(page, ORG_ADMIN, '/sign-in', { fresh });
    return { context, page };
  }

  test('sign in with the two-step code, report a distribution, see it in Our ledger', async ({ browser }) => {
    const { context, page } = await orgPage(browser, true);
    await page.goto('/workspace/distributions/new');
    await expect(page.getByRole('heading', { level: 1, name: 'Report a distribution' })).toBeVisible();
    // A draft from an earlier run is offered, never applied silently.
    const discard = page.getByRole('button', { name: 'Discard' });
    if (await discard.isVisible().catch(() => false)) await discard.click();

    const village = page.getByRole('combobox', { name: 'Village' });
    await village.fill('Noorgal');
    await page.getByRole('option', { name: /Noorgal centre/ }).first().click();

    await page.getByLabel('Item to add').selectOption({ index: 1 });
    await page.getByRole('button', { name: '+ Add item' }).click();
    await page.getByLabel(/^Quantity of /).first().fill('2');
    await page.getByLabel('Households', { exact: true }).fill('2');
    await page.getByLabel(/I confirm these items reached these households/).check();
    await expectNoSeriousA11yIssues(page);
    await page.getByRole('button', { name: 'Submit to the ledger' }).click();
    // A second run on the same day matches the first one; the form asks before sending it again.
    const again = page.getByRole('button', { name: 'It is a different delivery, submit' });
    const saved = page.waitForURL(/\/workspace\/ledger\/[0-9a-f-]{36}/);
    const first = await Promise.race([saved.then(() => 'saved'), again.waitFor().then(() => 'duplicate', () => 'closed')]);
    if (first === 'duplicate') await again.click();
    await saved;
    const id = page.url().match(/ledger\/([0-9a-f-]{36})/)![1]!;
    const refText = (await page.getByText(/RL-\d{2}-\d+ · DISTRIBUTION/).first().textContent()) ?? '';
    const reference = refText.match(/RL-\d{2}-\d+/)![0];
    const detail = await page.request.get(`/bff/distributions/${id}`);
    expect(detail.ok()).toBe(true);
    const emergency = ((await detail.json()) as { emergencySlug: string }).emergencySlug;
    created = { id, reference, emergency };

    await page.goto('/workspace/ledger');
    await expect(page.getByText(reference).first()).toBeVisible();
    await expectNoSeriousA11yIssues(page);
    await context.close();
  });

  test('make a promise', async ({ browser }) => {
    const { context, page } = await orgPage(browser);
    await page.goto('/workspace/pledges');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Noorgal has the largest tent gap in the seed; a district without a gap is refused (409).
    await page.getByLabel('District').selectOption('AF1514');
    await page.getByRole('radio', { name: /^Family tent/ }).check();
    await page.getByLabel(/^Quantity \(/).fill('3');
    await page.getByLabel('Deliver by').fill(daysFromToday(14));
    await expectNoSeriousA11yIssues(page);
    await page.getByRole('button', { name: 'Publish promise' }).click();
    await page.waitForURL(/\/workspace\/ledger\?view=promises&created=1/);
    await expect(page.getByText('Your promise is saved.')).toBeVisible();
    await context.close();
  });

  test('a coordinator verifies the new entry', async ({ browser }) => {
    expect(created, 'the report test must run first').not.toBeNull();
    const { id, reference, emergency } = created!;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signIn(page, COORDINATOR);
    await page.goto(`/coordination/verification?emergency=${emergency}&entry=${id}`);
    await expect(page.getByText(`ENTRY ${reference} · DISTRIBUTION`)).toBeVisible();
    await expectNoSeriousA11yIssues(page);
    await page.getByRole('button', { name: /^Verify at level \d$/ }).click();
    await expect
      .poll(async () => ((await (await page.request.get(`/bff/distributions/${id}`)).json()) as { status: string }).status, {
        timeout: 30_000,
      })
      .toBe('verified');
    await context.close();
  });
});
