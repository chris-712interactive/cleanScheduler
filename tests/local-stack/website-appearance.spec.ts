import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const customAccent = '#AA3366';
const oceanAccent = '#0284C7';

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

function appearanceCard(page: Page) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: 'Appearance' }) });
}

async function publicSiteAccent(page: Page): Promise<{ tenant: string; brand: string }> {
  await page.goto(`${residentialOrigin}/site`);
  const shell = page.locator('.tenant-site-canvas[data-template]').first();
  await expect(shell).toBeVisible();
  return shell.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      tenant: style.getPropertyValue('--tenant-brand').trim().toUpperCase(),
      brand: style.getPropertyValue('--color-brand-primary').trim().toUpperCase(),
    };
  });
}

test('website appearance saves a preset scheme and a custom accent', async ({ page }) => {
  await keepTrafficLocal(page);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);

  await page.goto(`${residentialOrigin}/settings/website`);
  await expect(page.getByRole('heading', { name: 'Website' })).toBeVisible();

  const publish = page.getByRole('button', { name: 'Publish website' });
  if (await publish.isVisible()) {
    await publish.click();
    await expect(page.getByText('Website published.', { exact: true })).toBeVisible();
  }

  const appearance = appearanceCard(page);
  await appearance.getByText('Ocean', { exact: true }).click();
  await appearance.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Website appearance updated.', { exact: true })).toBeVisible();
  expect(await publicSiteAccent(page)).toEqual({ tenant: oceanAccent, brand: oceanAccent });

  await page.goto(`${residentialOrigin}/settings/website`);
  const appearanceAgain = appearanceCard(page);
  await appearanceAgain.getByLabel('Custom accent color picker').fill(customAccent.toLowerCase());
  await appearanceAgain.getByLabel('Custom accent color', { exact: true }).fill(customAccent);
  await appearanceAgain.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Website appearance updated.', { exact: true })).toBeVisible();
  expect(await publicSiteAccent(page)).toEqual({ tenant: customAccent, brand: customAccent });
});
