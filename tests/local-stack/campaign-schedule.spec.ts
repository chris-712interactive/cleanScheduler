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

/** Visible campaign UI. Streaming can leave a hidden copy of the page outside `#main`. */
function campaignMain(page: Page) {
  return page.locator('#main');
}

/** The compose form renders one schedule field. Streaming can leave a hidden copy with the same id. */
function visibleScheduledAt(page: Page) {
  return campaignMain(page).locator('#campaign_scheduled_at').filter({ visible: true });
}

function visibleSendsValue(page: Page) {
  return campaignMain(page)
    .locator('dt', { hasText: /^Sends$/ })
    .locator('xpath=following-sibling::dd[1]')
    .filter({ visible: true });
}

function localDatetime(hoursAhead: number) {
  const at = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    at,
    value: `${read('year')}-${read('month')}-${read('day')}T${read('hour')}:${read('minute')}`,
    display: new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(at),
  };
}

test('owner drafts, schedules, reschedules, and cancels a campaign without sending', async ({
  page,
}) => {
  await keepTrafficLocal(page);
  const stamp = Date.now().toString().slice(-7);
  const name = `QA schedule ${stamp}`;
  const firstSend = localDatetime(48);
  const secondSend = localDatetime(72);
  const main = campaignMain(page);

  await signIn(page, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/campaigns/new`);
  await expect(main.getByRole('heading', { name: 'New campaign' })).toBeVisible({
    timeout: 30_000,
  });
  await main.getByLabel('Campaign name').fill(name);
  await main.getByLabel('Subject line').fill(`Spring note ${stamp}`);
  await expect(main.getByLabel('Audience', { exact: true })).toContainText(
    'Rebooking — one visit 30–60 days ago',
  );
  await main.getByLabel('Audience', { exact: true }).selectOption('rebooking');
  await expect(
    main.getByText('One-time clients whose only service visit was 30–60 days ago'),
  ).toBeVisible();
  await main.getByLabel('Audience name').fill(`QA rebooking ${stamp}`);
  await main.getByRole('button', { name: 'Save audience' }).click();
  await expect(main.getByLabel('Audience', { exact: true })).toContainText(`QA rebooking ${stamp}`);
  await main.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(main.getByRole('heading', { name })).toBeVisible();
  await expect(main.getByText('Draft', { exact: true })).toBeVisible();

  await visibleScheduledAt(page).fill(firstSend.value);
  await main.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page).toHaveURL(/scheduled=1/, { timeout: 30_000 });
  await expect(main.getByText('Scheduled', { exact: true })).toBeVisible();
  await expect(visibleSendsValue(page)).toHaveText(firstSend.display);

  await visibleScheduledAt(page).fill(secondSend.value);
  await expect(visibleScheduledAt(page)).toHaveValue(secondSend.value);
  await main.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(visibleSendsValue(page)).toHaveText(secondSend.display, { timeout: 30_000 });
  await expect(main.getByText('Scheduled', { exact: true })).toBeVisible();

  await main.getByRole('button', { name: 'Cancel schedule' }).click();
  await expect(page).toHaveURL(/cancelled=1/, { timeout: 30_000 });
  await expect(main.getByText('Draft', { exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Cancel schedule' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Send now' })).toBeVisible();

  await main.getByRole('button', { name: 'Duplicate' }).click();
  await expect(page).toHaveURL(/duplicated=1/, { timeout: 30_000 });
  await expect(main.getByRole('heading', { name: `${name} (copy)` })).toBeVisible();
  await expect(main.getByText('Draft', { exact: true })).toBeVisible();
});
