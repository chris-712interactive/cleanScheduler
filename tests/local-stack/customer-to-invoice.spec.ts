import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const timeZone = accounts.timeZone;
const jobPrice = '150.00';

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

function zonedParts(date: Date, zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    time: `${read('hour')}:${read('minute')}`,
  };
}

function visitWindow() {
  const start = new Date(Date.now() + 26 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const startParts = zonedParts(start, timeZone);
  const endParts = zonedParts(end, timeZone);
  return {
    date: startParts.date,
    starts: `${startParts.date}T${startParts.time}`,
    ends: `${endParts.date}T${endParts.time}`,
  };
}

test('office creates a customer, schedules a visit, and invoices the completed job', async ({
  page,
}) => {
  await keepTrafficLocal(page);
  const stamp = Date.now().toString().slice(-7);
  const first = `Ivy${stamp}`;
  const last = `Invoice${stamp}`;
  const fullName = `${first} ${last}`;
  const email = `ivy.${stamp}@example.test`;
  const locationLabel = `Ivy loft ${stamp}`;
  const window = visitWindow();

  await page.context().grantPermissions(['geolocation'], { origin: residentialOrigin });
  await page.context().setGeolocation({ latitude: 35.6, longitude: -82.4 });
  await signIn(page, accounts.residential.owner.email);

  await page.goto(`${residentialOrigin}/customers/new`);
  await expect(page.getByRole('heading', { name: 'Add customer' })).toBeVisible();
  await page.getByLabel('First name').fill(first);
  await page.getByLabel('Last name (optional)').fill(last);
  await page.locator('#email').fill(email);
  await page.getByRole('button', { name: 'Add customer' }).click();
  await expect(page).toHaveURL(/\/customers\/?(\?.*)?$/, { timeout: 30_000 });

  await page.goto(`${residentialOrigin}/customers?q=${last}`);
  await page
    .getByRole('link', { name: `View ${fullName}` })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: fullName })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Add location' }).click();
  await expect(page.getByRole('heading', { name: 'Add service location' })).toBeVisible();
  await page.locator('#new_prop_label').fill(locationLabel);
  await page.locator('#new_a1').fill('22 Invoice Lane');
  await page.locator('#new_city').fill('Asheville');
  await page.locator('#new_state').fill('NC');
  await page.locator('#new_zip').fill('28801');
  await page
    .locator('form')
    .filter({ has: page.locator('#new_a1') })
    .getByRole('button', { name: 'Add location' })
    .click();
  await expect(page.locator('details').filter({ hasText: locationLabel }).first()).toBeVisible({
    timeout: 30_000,
  });

  await page.goto(`${residentialOrigin}/schedule/new`);
  await expect(page.getByRole('heading', { name: 'New appointment' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel('Customer').click();
  await page.getByPlaceholder('Search by name…').fill(fullName);
  await page.getByRole('option', { name: fullName }).click();
  await page.locator('#visit_property').selectOption({ label: locationLabel });
  await page.locator('#visit_job_price').fill(jobPrice);
  await page.locator('#visit_title').fill(`Invoice visit ${stamp}`);
  await page.locator('#visit_starts').fill(window.starts);
  await page.locator('#visit_ends').fill(window.ends);
  await page.getByRole('button', { name: 'Add visit' }).click();
  await expect(page).toHaveURL(/\/schedule\/?(\?.*)?$/, { timeout: 30_000 });

  await page.goto(`${residentialOrigin}/schedule?date=${window.date}&view=day`);
  await page.getByRole('link', { name: new RegExp(`${fullName}.*open appointment`) }).click();
  await expect(page.getByRole('heading', { name: fullName })).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole('paragraph').filter({ hasText: `Invoice visit ${stamp}` }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Complete job' }).click();
  await expect(page.getByText('Did you collect payment from the customer?')).toBeVisible();
  await page.getByRole('button', { name: 'Yes' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Cash' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('Amount (USD)')).toHaveValue(jobPrice);
  await page.getByRole('button', { name: 'Mark complete' }).click();
  await expect(page.getByRole('link', { name: 'View invoice' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: 'View invoice' }).click();

  await expect(page).toHaveURL(/\/billing\/invoices\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByText('Invoice · paid')).toBeVisible();
  await expect(page.getByText('Total')).toBeVisible();
  await expect(page.getByText('$150.00').first()).toBeVisible();
  await expect(page.getByText('This invoice is paid in full.')).toBeVisible();
});
