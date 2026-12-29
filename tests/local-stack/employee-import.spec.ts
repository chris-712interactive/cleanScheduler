import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const commercialOrigin = `http://${accounts.commercial.slug}.lvh.me:3000`;

function visibleImportFile(page: Page) {
  return page.locator('#main').locator('#employee-import-file').filter({ visible: true });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('owner imports an employee and a re-upload sends no new invite', async ({ page }) => {
  const stamp = Date.now().toString().slice(-6);
  const email = `import.cleaner.${stamp}@example.test`;
  const csv = [
    'Full name,Email,Phone,Employee id,Status',
    `Casey Import,${email},8285550199,E-${stamp},Active`,
  ].join('\n');

  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/employees`);
  await expect(page.getByRole('link', { name: 'Import' })).toBeVisible();
  await page.goto(`${residentialOrigin}/employees/import`);
  await expect(page.getByRole('heading', { name: 'Import employees' })).toBeVisible();

  await visibleImportFile(page).setInputFiles({
    name: 'employees.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByRole('cell', { name: 'Casey Import' })).toBeVisible();
  await expect(page.locator('#main').getByRole('cell', { name: 'Invite' })).toBeVisible();
  await page.locator('#main').getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Invited 1/)).toBeVisible();

  await page.goto(`${residentialOrigin}/employees`);
  await expect(page.getByText(email).first()).toBeVisible();

  await page.goto(`${residentialOrigin}/employees/import`);
  await visibleImportFile(page).setInputFiles({
    name: 'employees.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByRole('cell', { name: 'Invite pending' })).toBeVisible();
  await page.locator('#main').getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Invited 0/)).toBeVisible();

  await signIn(page, commercialOrigin, accounts.commercial.owner.email);
  await page.goto(`${commercialOrigin}/employees`);
  await expect(page.getByText(email)).toHaveCount(0);
});

test('a field employee cannot open employee import', async ({ page }) => {
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/employees/import`);
  await expect(page).not.toHaveURL(/\/employees\/import$/);
  await expect(page.getByRole('heading', { name: 'Import employees' })).toHaveCount(0);
});
