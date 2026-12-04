import { expect, type Page } from '@playwright/test';
import { shownOrMailedCode } from './helpers';

const API = process.env.E2E_API_URL ?? 'http://localhost:4600/v1';

/** True when the running API has the join code step (POST /auth/join/verify, decision 2). */
export function apiHasJoinCode(): Promise<boolean> {
  return apiHasPath('/auth/join/verify');
}

/** True when the running API's contract lists a path ending in `suffix` (a newer API than some test machines run). */
export async function apiHasPath(suffix: string): Promise<boolean> {
  try {
    const res = await fetch(`${API}/openapi.json`);
    const doc = (await res.json()) as { paths?: Record<string, unknown> };
    return Object.keys(doc.paths ?? {}).some((p) => p.endsWith(suffix));
  } catch {
    return false;
  }
}

/** Fills W07 "Ask to join" and sends step 1. */
export async function fillJoinForm(page: Page, values: { orgName: string; email: string; password: string }): Promise<void> {
  const join = page.getByRole('region', { name: /not on Rana yet/ });
  await join.getByLabel('Organisation name (as registered)').fill(values.orgName);
  await join.getByLabel('Your name').fill('E2E Applicant');
  await join.getByLabel('Work email').fill(values.email);
  await join.getByLabel('Choose a password').fill(values.password);
  await join.locator('#j-prov').click();
  await join.getByRole('checkbox').first().check();
  await join.locator('#j-prov').click();
  await join.getByRole('checkbox', { name: /Everything we report/ }).check();
  await join.getByRole('button', { name: 'Send request to join' }).click();
}

/** The code for `email` on the join code step (see shownOrMailedCode). */
export function joinCode(page: Page, email: string, since: number): Promise<string> {
  return shownOrMailedCode(page, 'join-dev-code', email, since);
}

/** Joins as a new applicant and ends on the waiting page, signed in. */
export async function joinAsApplicant(page: Page, values: { orgName: string; email: string; password: string }): Promise<void> {
  await page.goto('/sign-in');
  const since = Date.now();
  await fillJoinForm(page, values);
  await expect(page.getByRole('heading', { level: 2, name: 'Enter the code we emailed' })).toBeVisible();
  const code = await joinCode(page, values.email, since);
  await page.getByLabel('Digit 1').fill(code);
  await page.getByRole('button', { name: 'Send request to join' }).click();
  await page.waitForURL(/\/sign-in\/pending/);
}
