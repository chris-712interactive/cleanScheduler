import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const commercialOrigin = `http://${accounts.commercial.slug}.lvh.me:3000`;

function visibleImportFile(page: Page) {
  return page.locator('#main').locator('#schedule-import-file').filter({ visible: true });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('owner imports an upcoming visit and a re-upload creates nothing', async ({ page }) => {
  const stamp = Date.now().toString().slice(-6);
  const title = `Import visit ${stamp}`;
  const csv = [
    'Client name,Client email,Date,Visit title,Service Street,Service Zip,Scheduled duration',
    `Riley Example,customer.residential@example.test,06/15/2027 10:00 AM,${title},1 Home Street,28801,2 hours`,
  ].join('\n');

  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/schedule/import`);
  await expect(page.getByRole('heading', { name: 'Import schedule' })).toBeVisible();
  await expect(
    page
      .locator('#main')
      .getByText(/does not send email, text messages, or webhooks/i)
      .first(),
  ).toBeVisible();

  await visibleImportFile(page).setInputFiles({
    name: 'visits.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByRole('cell', { name: title })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'New visit' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Created 1 visits and 0 series/)).toBeVisible();

  await page.goto(`${residentialOrigin}/schedule?date=2027-06-15&view=day`);
  await expect(page.getByText(title).first()).toBeVisible();

  await page.goto(`${residentialOrigin}/schedule/import`);
  await visibleImportFile(page).setInputFiles({
    name: 'visits.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByRole('cell', { name: 'Already here' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Created 0 visits and 0 series/)).toBeVisible();

  await signIn(page, commercialOrigin, accounts.commercial.owner.email);
  await page.goto(`${commercialOrigin}/schedule?date=2027-06-15&view=day`);
  await expect(page.getByText(title)).toHaveCount(0);
});

test('a field employee cannot open schedule import', async ({ page }) => {
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/schedule/import`);
  await expect(page).toHaveURL(/access=restricted/);
  await expect(page.getByRole('heading', { name: 'Import schedule' })).toHaveCount(0);
});
