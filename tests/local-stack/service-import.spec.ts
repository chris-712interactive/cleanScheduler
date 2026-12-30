import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const proOrigin = `http://${accounts.pro.slug}.lvh.me:3000`;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const commercialOrigin = `http://${accounts.commercial.slug}.lvh.me:3000`;

function visibleImportFile(page: Page) {
  return page.locator('#main').locator('#service-import-file').filter({ visible: true });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('owner imports a service and a re-upload creates no duplicate', async ({ page }) => {
  const stamp = Date.now().toString().slice(-6);
  const name = `Patio refresh ${stamp}`;
  const csv = [
    'Name,Previous system ID,Description,Property kind,Duration minutes,Crew size,Pricing type,Price',
    `${name},svc-${stamp},Imported patio,residential,90,1,flat,175`,
  ].join('\n');

  await signIn(page, proOrigin, accounts.pro.owner.email);
  await page.goto(`${proOrigin}/settings/services`);
  await expect(page.getByRole('link', { name: 'Import services' })).toBeVisible();
  await page.goto(`${proOrigin}/settings/services/import`);
  await expect(page.getByRole('heading', { name: 'Import services' })).toBeVisible();

  await visibleImportFile(page).setInputFiles({
    name: 'services.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByRole('cell', { name, exact: true })).toBeVisible();
  await page.locator('#main').getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Created 1 job types/)).toBeVisible();

  await page.goto(`${proOrigin}/settings/services`);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByText('$175.00').first()).toBeVisible();

  await page.goto(`${proOrigin}/settings/services/import`);
  await visibleImportFile(page).setInputFiles({
    name: 'services.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByText(/already in this workspace/)).toBeVisible();

  await signIn(page, commercialOrigin, accounts.commercial.owner.email);
  await page.goto(`${commercialOrigin}/settings/services`);
  await expect(page.getByRole('heading', { name })).toHaveCount(0);
});

test('a starter workspace cannot create a custom job type from import', async ({ page }) => {
  const stamp = Date.now().toString().slice(-6);
  const csv = ['Name,Pricing type,Price', `Starter custom ${stamp},flat,99`].join('\n');
  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/settings/services/import`);
  await visibleImportFile(page).setInputFiles({
    name: 'services.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByText('Inactive offer')).toBeVisible();
});

test('a field employee cannot open service import', async ({ page }) => {
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/settings/services/import`);
  await expect(page).not.toHaveURL(/\/settings\/services\/import$/);
  await expect(page.getByRole('heading', { name: 'Import services' })).toHaveCount(0);
});
