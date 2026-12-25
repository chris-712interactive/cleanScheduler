import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const customerOrigin = 'http://my.lvh.me:3000';

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await expect(page.getByText(/start your free trial/i)).toHaveCount(0);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('customer portal messages lists only the signed-in customer threads', async ({ page }) => {
  const subject = `QA portal thread ${Date.now()}`;

  await signIn(page, customerOrigin, accounts.residential.portalUser.email);
  await page.goto(`${customerOrigin}/messages`);
  await expect(page.getByRole('heading', { name: 'Messages' })).toBeVisible();
  await expect(page.getByText(/permission denied for table/i)).toHaveCount(0);
  await expect(page.getByText('Could not load threads')).toHaveCount(0);

  const form = page.locator('#main form').filter({ visible: true }).first();
  await form.getByLabel('Subject').fill(subject);
  await form.getByLabel('Message').fill('Please confirm the next visit window.');
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/\/messages\/[0-9a-f-]{36}/i, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: subject })).toBeVisible();

  await page.goto(`${customerOrigin}/messages`);
  await expect(page.getByText(subject).first()).toBeVisible();

  await page.goto(`${customerOrigin}/messages/00000000-0000-4000-8000-000000000099`);
  await expect(page.getByRole('heading', { name: subject })).toHaveCount(0);
  await expect(page.getByText(/permission denied for table/i)).toHaveCount(0);
});
