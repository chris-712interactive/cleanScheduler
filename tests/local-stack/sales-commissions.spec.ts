import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const apexOrigin = 'http://lvh.me:3000';
const adminOrigin = 'http://admin.lvh.me:3000';
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;

async function signInOn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('sales rep A cannot see sales rep B commissions', async ({ page }) => {
  await signInOn(page, apexOrigin, accounts.salesRepA.email);
  await expect(page).toHaveURL(new RegExp(`^${adminOrigin.replaceAll('.', '\\.')}`), {
    timeout: 30_000,
  });
  await page.goto(`${adminOrigin}/commissions`);
  await expect(page.getByRole('heading', { name: 'Commissions' })).toBeVisible();
  await expect(page.getByText('Alpha Commission Co')).toHaveCount(0);
  await page
    .getByRole('link', { name: /\d{4}-\d{2}/ })
    .first()
    .click();
  await expect(page.getByText('Alpha Commission Co')).toBeVisible();
  await expect(page.getByText('Beta Commission Co')).toHaveCount(0);

  const csv = await page.request.get(`${adminOrigin}/commissions/export`);
  expect(csv.ok()).toBeTruthy();
  const body = await csv.text();
  expect(body).toContain('Alpha Commission Co');
  expect(body).not.toContain('Beta Commission Co');
});

test('sales rep B cannot see sales rep A commissions', async ({ page }) => {
  await signInOn(page, apexOrigin, accounts.salesRepB.email);
  await expect(page).toHaveURL(new RegExp(`^${adminOrigin.replaceAll('.', '\\.')}`), {
    timeout: 30_000,
  });
  await page.goto(`${adminOrigin}/commissions`);
  await page
    .getByRole('link', { name: /\d{4}-\d{2}/ })
    .first()
    .click();
  await expect(page.getByText('Beta Commission Co')).toBeVisible();
  await expect(page.getByText('Alpha Commission Co')).toHaveCount(0);
});

test('tenant users and signed-out visitors cannot open commissions', async ({ page }) => {
  await page.goto(`${adminOrigin}/commissions`);
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 30_000 });

  await signInOn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${adminOrigin}/commissions`);
  await expect(page.getByRole('heading', { name: 'Commissions' })).toHaveCount(0);
});
