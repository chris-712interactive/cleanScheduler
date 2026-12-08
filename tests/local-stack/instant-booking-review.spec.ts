import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const shots = 'test-results/local-stack';
const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;

/** Marketing footer badge. Sign-in renders it; the request is still aborted. */
const MARKETING_BADGE_IMAGE = 'https://www.itechguides.com/best/badge/clean-scheduler.svg';

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

async function keepTrafficLocal(page: Page): Promise<string[]> {
  const leaks: string[] = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      leaks.push(url);
      return route.abort();
    }
    const local =
      host === 'localhost' || host === '127.0.0.1' || host === 'lvh.me' || host.endsWith('.lvh.me');
    if (!local) {
      if (url !== MARKETING_BADGE_IMAGE) leaks.push(url);
      return route.abort();
    }
    return route.continue();
  });
  return leaks;
}

async function signIn(page: Page) {
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(accounts.residential.owner.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

function bookingSection(page: Page, name: string) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name }) });
}

test('office approves and declines a pending instant booking', async ({ page }) => {
  const leaks = await keepTrafficLocal(page);
  await signIn(page);
  await page.goto(`${residentialOrigin}/settings/booking-requests/review`);
  await expect(page.getByRole('heading', { name: 'Booking review' })).toBeVisible();

  const declined = bookingSection(page, 'Declined Capture Example · Declined instant booking');
  await expect(declined).toBeVisible();
  await expect(
    declined.getByText('This booking was declined, so the card was not charged.'),
  ).toBeVisible();
  await expect(declined.getByRole('button', { name: /Capture/ })).toHaveCount(0);
  await expect(declined.getByRole('button', { name: 'Decline' })).toHaveCount(0);

  const approve = bookingSection(page, 'Pending Approve Example · Approve instant booking');
  await expect(approve.getByRole('button', { name: 'Approve visit' })).toBeVisible();
  await approve.getByRole('button', { name: 'Approve visit' }).click();
  await expect(approve).toHaveCount(0, { timeout: 30_000 });

  const decline = bookingSection(page, 'Pending Decline Example · Decline instant booking');
  await expect(decline.getByRole('button', { name: 'Decline' })).toBeVisible();
  await decline.getByRole('button', { name: 'Decline' }).click();
  await expect(decline).toHaveCount(0, { timeout: 30_000 });

  await expect(
    page.getByRole('heading', { name: 'Pending Approve Example · Approve instant booking' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Pending Decline Example · Decline instant booking' }),
  ).toHaveCount(0);
  await expect(
    declined.getByText('This booking was declined, so the card was not charged.'),
  ).toBeVisible();

  expect(leaks).toEqual([]);
  await shot(page, 'office-instant-booking-review');
});
