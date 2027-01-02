import { expect, test, type Browser, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';
import { completePlatformStaffMfa } from './platformStaffMfa';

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

function isAuthCookie(name: string): boolean {
  return name.includes('auth-token') || name.startsWith('sb-');
}

async function mintUnusedHandoffUrl(page: Page, email: string): Promise<string> {
  let captured = '';
  await page.route('**/auth/handoff?*', async (route) => {
    if (!captured) captured = route.request().url();
    await route.abort();
  });
  await signInOn(page, apexOrigin, email);
  await expect.poll(() => captured, { timeout: 30_000 }).not.toBe('');
  await page.unroute('**/auth/handoff?*');
  return captured;
}

async function expectSignedOut(page: Page) {
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
}

async function openFreshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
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
  await completePlatformStaffMfa(page, accounts.platformAdmin.email);
  await expect(page).toHaveURL(new RegExp(`^${adminOrigin.replaceAll('.', '\\.')}`), {
    timeout: 30_000,
  });
  await page.goto(`${adminOrigin}/`);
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

test('replaying a redeemed handoff token leaves the browser signed out', async ({
  page,
  browser,
}) => {
  const handoffUrl = await mintUnusedHandoffUrl(page, accounts.residential.owner.email);
  const redeemPage = await openFreshPage(browser);
  await redeemPage.goto(handoffUrl);
  await expect(redeemPage).toHaveURL(new RegExp(`^${residentialOrigin.replaceAll('.', '\\.')}`), {
    timeout: 30_000,
  });
  await expect(redeemPage).not.toHaveURL(/\/sign-in/);

  const replayPage = await openFreshPage(browser);
  await replayPage.goto(handoffUrl);
  await expectSignedOut(replayPage);
  await replayPage.goto(`${residentialOrigin}/`);
  await expectSignedOut(replayPage);
});

test('a handoff token presented on the wrong host leaves the browser signed out', async ({
  page,
  browser,
}) => {
  const handoffUrl = await mintUnusedHandoffUrl(page, accounts.residential.owner.email);
  const wrongHostUrl = handoffUrl.replace(residentialOrigin, adminOrigin);
  expect(wrongHostUrl).not.toBe(handoffUrl);

  const wrongHostPage = await openFreshPage(browser);
  await wrongHostPage.goto(wrongHostUrl);
  await expectSignedOut(wrongHostPage);
  await wrongHostPage.goto(`${adminOrigin}/`);
  await expectSignedOut(wrongHostPage);
});

test('handoff clears apex auth cookies and keeps the target session host-only', async ({
  page,
}) => {
  await signInOn(page, apexOrigin, accounts.residential.owner.email);
  await expect(page).toHaveURL(new RegExp(`^${residentialOrigin.replaceAll('.', '\\.')}/?`), {
    timeout: 30_000,
  });

  const cookies = await page.context().cookies();
  const apexAuthCookies = cookies.filter(
    (cookie) =>
      isAuthCookie(cookie.name) &&
      (cookie.domain === 'lvh.me' || cookie.domain === '.lvh.me') &&
      cookie.value,
  );
  expect(apexAuthCookies).toEqual([]);

  const targetAuthCookies = cookies.filter(
    (cookie) =>
      isAuthCookie(cookie.name) && cookie.domain.replace(/^\./, '') === 'qa-residential.lvh.me',
  );
  expect(targetAuthCookies.length).toBeGreaterThan(0);
  for (const cookie of cookies.filter((item) => isAuthCookie(item.name))) {
    expect(cookie.domain.startsWith('.')).toBe(false);
    expect(cookie.domain).not.toBe('lvh.me');
  }
});
