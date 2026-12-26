import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const commercialOrigin = `http://${accounts.commercial.slug}.lvh.me:3000`;

/** The import page renders one file input. A route swap can leave a hidden copy in the document. */
function visibleImportFile(page: Page) {
  return page.locator('#main').locator('#customer-import-file').filter({ visible: true });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('owner imports a CSV and another tenant cannot see those customers', async ({ page }) => {
  const stamp = Date.now().toString().slice(-7);
  const first = `Nia${stamp}`;
  const last = `Importcheck${stamp}`;
  const email = `nia.${stamp}@example.test`;
  const csv = [
    'First Name,Last Name,Email,Phone,Address,City,State,Zip',
    `${first},${last},${email},(239) 555-0148,4242 Fixture Lane,Fort Myers,FL,33901`,
  ].join('\n');

  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/customers/import`);
  await expect(page.getByRole('heading', { name: 'Import customers' })).toBeVisible();
  await expect(
    page.getByText(/does not send email, text messages, or customer portal invites/i),
  ).toBeVisible();

  await visibleImportFile(page).setInputFiles({
    name: 'customers.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByRole('cell', { name: `${first} ${last}` })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'New customer' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Created 1\./)).toBeVisible();

  await page.goto(`${residentialOrigin}/customers?q=${last}`);
  await expect(page.getByRole('link', { name: `View ${first} ${last}` }).first()).toBeVisible();

  await page.goto(`${residentialOrigin}/customers/import`);
  await expect(page.getByRole('heading', { name: 'Import customers' })).toBeVisible();
  await visibleImportFile(page).setInputFiles({
    name: 'customers.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByRole('cell', { name: 'Already here' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Created 0\./)).toBeVisible();

  await signIn(page, commercialOrigin, accounts.commercial.owner.email);
  await page.goto(`${commercialOrigin}/customers?q=${last}`);
  await expect(page.getByText('No customers match your search.').first()).toBeVisible();
  await expect(page.getByText(`${first} ${last}`)).toHaveCount(0);
});

test('a field employee cannot open customer import', async ({ page }) => {
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/customers/import`);
  await expect(page).toHaveURL(/access=restricted/);
  await expect(
    page.getByText('That page is only available to workspace owners and admins.').first(),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Import customers' })).toHaveCount(0);
});
