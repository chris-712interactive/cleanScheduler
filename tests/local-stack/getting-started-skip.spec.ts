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

test('office can skip required and optional getting-started steps and still reopen them', async ({
  page,
}) => {
  await keepTrafficLocal(page);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);

  await page.goto(`${residentialOrigin}/`);
  const nextUp = page.getByRole('heading', { name: 'Next up' });
  if (await nextUp.isVisible().catch(() => false)) {
    const skipButtons = page.getByRole('button', { name: /Skip .+ for now/ });
    await expect(skipButtons.first()).toBeVisible();
  }

  await page.goto(`${residentialOrigin}/getting-started`);
  await expect(page.getByRole('heading', { level: 1, name: 'Getting started' })).toBeVisible();

  const business = page.locator('li').filter({ hasText: 'Complete business profile' });
  await expect(
    business.getByRole('button', { name: 'Skip Complete business profile for now' }),
  ).toBeVisible();
  await business.getByRole('button', { name: 'Skip Complete business profile for now' }).click();
  await expect(business.getByText('Skipped')).toBeVisible();
  await expect(business.getByRole('link', { name: /Complete business profile/ })).toBeVisible();

  const compensation = page.locator('li').filter({ hasText: 'Set compensation rules' });
  await compensation.getByRole('button', { name: 'Skip Set compensation rules for now' }).click();
  await expect(compensation.getByText('Skipped')).toBeVisible();

  await business.getByRole('link', { name: /Complete business profile/ }).click();
  await expect(page.getByRole('heading', { name: 'Business settings' })).toBeVisible();
});
