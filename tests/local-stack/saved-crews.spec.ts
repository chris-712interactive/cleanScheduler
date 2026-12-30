import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const proOrigin = `http://${accounts.pro.slug}.lvh.me:3000`;
const commercialOrigin = `http://${accounts.commercial.slug}.lvh.me:3000`;
const pausedOrigin = `http://${accounts.paused.slug}.lvh.me:3000`;

function workspaceDayKey(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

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

test('pro office saves a crew and assigns it to one visit', async ({ page }) => {
  await keepTrafficLocal(page);
  const day = workspaceDayKey(accounts.timeZone);
  await signIn(page, proOrigin, accounts.pro.owner.email);

  await page.goto(`${proOrigin}/settings/crews`);
  await expect(page.getByRole('heading', { level: 1, name: 'Saved crews' })).toBeVisible();
  await page.getByLabel('Name').fill('Team A');
  await page.getByRole('checkbox', { name: 'Nora Pro (owner)' }).check();
  await page.getByRole('checkbox', { name: 'Sam Route (employee)' }).check();
  await page.getByRole('button', { name: 'Save crew', exact: true }).click();
  const savedCrew = page.getByRole('article', { name: 'Team A' });
  await expect(savedCrew).toBeVisible();
  await expect(savedCrew.getByRole('checkbox', { name: 'Nora Pro (owner)' })).toBeChecked();
  await expect(savedCrew.getByRole('checkbox', { name: 'Sam Route (employee)' })).toBeChecked();
  await expect(page.getByText('Crew saved.', { exact: true })).toBeVisible();

  const visitId = accounts.pro.visits[1]?.id;
  expect(visitId).toBeTruthy();
  await page.goto(`${proOrigin}/schedule/${visitId}`);
  await page.getByLabel('Assign crew').selectOption({ label: 'Team A' });
  await page.getByRole('button', { name: 'Assign crew', exact: true }).click();

  const saved = page.getByText('Crew assignment saved.', { exact: true });
  const anyway = page.getByRole('button', { name: 'Assign anyway' });
  const overlap = page.getByRole('checkbox', { name: /schedule this overlap/i });
  await expect(saved.or(anyway).or(overlap)).toBeVisible({ timeout: 20_000 });
  if (await anyway.isVisible()) {
    await anyway.click();
    await page.getByRole('button', { name: 'Assign crew', exact: true }).click();
  } else if (await overlap.isVisible()) {
    await overlap.check();
    await page.getByRole('button', { name: 'Assign crew', exact: true }).click();
  }
  await expect(saved).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Nora Pro (owner)' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Sam Route (employee)' })).toBeChecked();

  await page.goto(`${proOrigin}/schedule?view=day&date=${day}`);
  const crewFilter = page.locator('#main').getByLabel('Saved crew');
  await expect(crewFilter).toHaveCount(1);
  await crewFilter.selectOption({ label: 'Team A' });
  await expect(crewFilter.locator('option:checked')).toHaveText('Team A');
  await expect(page.getByRole('link', { name: /Lane Sample/ }).first()).toBeVisible();
});

test('starter and paused workspaces do not open saved crews', async ({ page }) => {
  await keepTrafficLocal(page);
  await signIn(page, commercialOrigin, accounts.commercial.owner.email);
  await page.goto(`${commercialOrigin}/settings/crews`);
  await expect(
    page.getByRole('heading', { name: 'Saved crews are on Business and Pro' }),
  ).toBeVisible();
  await expect(page.getByText(/included in the Business plan/i)).toBeVisible();
  const day = workspaceDayKey(accounts.timeZone);
  await page.goto(`${commercialOrigin}/schedule?view=day&date=${day}`);
  await expect(page.getByLabel('Saved crew')).toHaveCount(0);

  await signIn(page, pausedOrigin, accounts.paused.owner.email);
  await page.goto(`${pausedOrigin}/settings/crews`);
  await expect(page.getByText(/subscription is paused/i)).toBeVisible();
});
