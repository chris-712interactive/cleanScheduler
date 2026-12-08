import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const proOrigin = `http://${accounts.pro.slug}.lvh.me:3000`;
const commercialOrigin = `http://${accounts.commercial.slug}.lvh.me:3000`;

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('office sees the seeded text thread and another workspace does not', async ({ page }) => {
  await signIn(page, proOrigin, accounts.pro.owner.email);
  await page.goto(`${proOrigin}/messages/texts`);

  const thread = page.getByRole('region', { name: 'Text thread' });
  const lane = page.getByRole('link', { name: /Lane Sample/ });
  await expect(page.getByRole('heading', { name: 'Text messages' })).toBeVisible();
  await expect(lane).toBeVisible();
  await expect(lane.getByText('1 unread')).toBeVisible();
  await expect(thread.getByText('Can you come Thursday?')).toBeVisible();
  await expect(thread.getByText('On our way Thursday.')).toBeVisible();
  await expect(thread.getByText('Delivered', { exact: true })).toBeVisible();
  await expect(thread.getByText('Received', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Reply' })).toBeVisible();
  await expect(thread.getByText(/Dec 1, 2026,\s+10:00\s+AM/)).toBeVisible();

  await page.goto(`${proOrigin}/messages/texts?conversation=33333333-3333-4333-8333-333333333804`);
  await expect(thread.getByRole('heading', { name: 'Unassigned number' })).toBeVisible();
  await expect(thread.getByText('Which account is this?')).toBeVisible();
  await expect(thread.getByText('More than one customer has this number.')).toBeVisible();
  const customer = page.getByLabel('Customer');
  await expect(customer.locator('option', { hasText: 'Ada Share' })).toHaveCount(1);
  await expect(customer.locator('option', { hasText: 'Bea Share' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Customer profile' })).toHaveCount(0);

  await signIn(page, commercialOrigin, accounts.commercial.owner.email);
  await page.goto(`${commercialOrigin}/messages/texts`);
  await expect(page.getByRole('heading', { name: 'Text messages' })).toBeVisible();
  await expect(page.getByText('Can you come Thursday?')).toHaveCount(0);
  await expect(page.getByText('Lane Sample')).toHaveCount(0);
  const inbox = page.locator('#main').getByRole('list', { name: 'Text conversations' }).first();
  await expect(inbox.getByText('No text conversations yet.')).toBeVisible();
});
