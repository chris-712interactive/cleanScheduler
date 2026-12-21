import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;

async function keepTrafficLocal(page: Page) {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    const local =
      host === 'localhost' || host === '127.0.0.1' || host === 'lvh.me' || host.endsWith('.lvh.me');
    if (local) return route.continue();
    return route.abort();
  });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('office creates and selects a referral reward template on the setup page', async ({
  page,
}) => {
  await keepTrafficLocal(page);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);

  await page.goto(`${residentialOrigin}/settings/referrals`);
  await expect(page.getByRole('heading', { level: 1, name: 'Referral program' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Create a reward template', exact: true }),
  ).toBeVisible();

  const stamp = Date.now().toString(36).toUpperCase();
  const name = `QA referral credit ${stamp}`;
  const code = `REF${stamp}`.slice(0, 16);

  await page.locator('#referral_reward_name').fill(name);
  await page.locator('#referral_reward_code').fill(code);
  await page.locator('#referral_reward_dollar_value').fill('25.00');
  await page.getByRole('button', { name: 'Create reward template' }).click();

  await expect(
    page.locator('#main').getByText('Reward template created and selected.'),
  ).toBeVisible();
  const referrerSelect = page.getByLabel('Referrer reward template');
  await expect(referrerSelect).toContainText(name);
  await expect(referrerSelect.locator('option:checked')).toContainText(name);

  await page.getByLabel('Enable customer referral program').check();
  await expect(page.getByRole('button', { name: 'Save referral program' })).toBeEnabled();
  await expect(referrerSelect.locator('option:checked')).toContainText(name);
  await page.getByRole('button', { name: 'Save referral program' }).click();
  await expect(page.locator('#main').getByText('Referral program saved.')).toBeVisible();
  await expect(referrerSelect.locator('option:checked')).toContainText(name);

  await page.reload();
  await expect(page.getByLabel('Referrer reward template').locator('option:checked')).toContainText(
    name,
  );

  await page.locator('#referral_reward_name').fill(`${name} duplicate`);
  await page.locator('#referral_reward_code').fill(code);
  await page.locator('#referral_reward_dollar_value').fill('10.00');
  await page.getByRole('button', { name: 'Create reward template' }).click();
  await expect(
    page.locator('#main').getByText('That promo code already exists in this workspace.'),
  ).toBeVisible();
});
