import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const timeZone = accounts.timeZone;

async function keepTrafficLocal(page: Page) {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    const local =
      host === 'localhost' || host === '127.0.0.1' || host === 'lvh.me' || host.endsWith('.lvh.me');
    if (local) return route.continue();
    return route.abort();
  });
}

async function signIn(page: Page, email: string) {
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

function tomorrowSlot() {
  const at = new Date(Date.now() + 26 * 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${read('year')}-${read('month')}-${read('day')}`, time: '10:00' };
}

test('owner publishes an opening, receives a public application, and marks the applicant showed', async ({
  page,
}) => {
  await keepTrafficLocal(page);
  const stamp = Date.now().toString().slice(-7);
  const title = `Weekend cleaner ${stamp}`;
  const applicant = `Morgan Apply ${stamp}`;
  const email = `morgan.${stamp}@example.test`;
  const slot = tomorrowSlot();

  await signIn(page, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/hiring`);
  await expect(page.getByRole('heading', { name: 'Hiring' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: 'New opening' }).click();
  await expect(page.getByRole('heading', { name: 'New opening' })).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/hiring\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.locator('#main').getByText('Draft', { exact: true })).toBeVisible();

  await page.locator('#main input[name="pay_text"]').fill('$18–$22/hour to start');
  await page.locator('#main input[name="schedule_text"]').fill('Weekdays, 8:00–3:00');
  await page.locator('#main input[name="area_text"]').fill('Asheville');
  await page.getByRole('button', { name: 'Open the link' }).click();
  await expect(page.locator('#main').getByText('Live', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/\/apply\//)).toBeVisible();

  await page.locator('input[name="slot_date"]').fill(slot.date);
  await page.locator('input[name="slot_time"]').fill(slot.time);
  await page.locator('input[name="meeting_text"]').fill('Shop phone interview');
  await page.getByRole('button', { name: 'Publish slot' }).click();
  await expect(
    page.getByText('Slot published. The next person who passes the screen gets it.', {
      exact: true,
    }),
  ).toBeVisible({ timeout: 30_000 });

  const applyPath =
    (await page.locator('p').filter({ hasText: '/apply/' }).first().textContent()) ?? '';
  const applyUrl = applyPath.trim();
  expect(applyUrl).toContain('/apply/');

  await page.goto(applyUrl.startsWith('http') ? applyUrl : `${residentialOrigin}${applyUrl}`);
  await expect(page.getByRole('heading', { name: 'QA Residential Cleaning' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(title)).toBeVisible();
  await page.locator('input[name="full_name"]').fill(applicant);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="phone"]').fill('8285550148');
  for (const question of [
    'Are you 18 or older?',
    'Do you have reliable transportation to the job?',
    'Do you accept the pay shown above?',
    'Can you work the days and hours shown above?',
    'Are you willing to complete a background check before working in customer homes?',
  ]) {
    await page.getByRole('group', { name: question }).getByLabel('Yes').check();
  }
  await page.getByRole('checkbox', { name: /I agree that this company may email me/ }).check();
  await expect(page.locator('input[name="started_at"]')).not.toHaveValue('');
  await expect(page.getByRole('button', { name: 'Submit application' })).toBeEnabled();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(
    page.getByText(
      'You passed the first questions. Check your email and confirm the time to hold it.',
    ),
  ).toBeVisible({ timeout: 30_000 });

  await page.goto(`${residentialOrigin}/hiring`);
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
  const applicantCard = page.locator('article').filter({ hasText: applicant });
  await expect(applicantCard).toBeVisible();
  await expect(applicantCard.getByText('Hold sent', { exact: true })).toBeVisible();
  await applicantCard.getByRole('button', { name: 'Showed' }).click();
  await expect(applicantCard.getByText('Showed', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#main').getByText('Ready to decide')).toBeVisible();

  await page.locator('details').filter({ hasText: 'Role' }).locator('summary').click();
  await page.getByRole('button', { name: 'Close opening' }).click();
  await expect(page.locator('#main').getByText('Closed', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
});
