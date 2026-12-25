import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const apexOrigin = 'http://lvh.me:3000';
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const customerOrigin = 'http://my.lvh.me:3000';
const adminOrigin = 'http://admin.lvh.me:3000';

async function signInOn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('apex sign-in lands on the workspace without a second prompt', async ({ page }) => {
  await signInOn(page, apexOrigin, accounts.residential.owner.email);
  await expect(page).toHaveURL(new RegExp(`^${residentialOrigin.replaceAll('.', '\\.')}/?`), {
    timeout: 30_000,
  });
  await expect(page).not.toHaveURL(/\/sign-in/);
  await expect(page).not.toHaveURL(/[?&]handoff=/);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toHaveCount(0);
});

test('apex customer sign-in lands on the customer portal in one step', async ({ page }) => {
  await signInOn(page, apexOrigin, accounts.residential.portalUser.email);
  await expect(page).toHaveURL(new RegExp(`^${customerOrigin.replaceAll('.', '\\.')}/?`), {
    timeout: 30_000,
  });
  await expect(page).not.toHaveURL(/\/sign-in/);
  await expect(page).not.toHaveURL(/[?&]handoff=/);
});

test('apex staff sign-in lands on admin in one step', async ({ page }) => {
  await signInOn(page, apexOrigin, accounts.platformAdmin.email);
  await expect(page).toHaveURL(new RegExp(`^${adminOrigin.replaceAll('.', '\\.')}/?`), {
    timeout: 30_000,
  });
  await expect(page).not.toHaveURL(/\/sign-in/);
  await expect(page).not.toHaveURL(/[?&]handoff=/);
});

test('same-host workspace sign-in stays on that host', async ({ page }) => {
  await signInOn(page, residentialOrigin, accounts.residential.owner.email);
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(`^${residentialOrigin.replaceAll('.', '\\.')}`));
  await expect(page).not.toHaveURL(/[?&]handoff=/);
});
