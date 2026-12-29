import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const apexOrigin = 'http://lvh.me:3000';
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const tenantId = accounts.residential.tenantId;

function localAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  if (!url || !key) throw new Error('Local stack Supabase URL and service role are required.');
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('This test only writes the disposable local database.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

async function insertEmployeeInvite(email: string): Promise<string> {
  const admin = localAdmin();
  const expires = new Date();
  expires.setUTCDate(expires.getUTCDate() + 7);
  await admin
    .from('employee_invites')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('email_normalized', email)
    .is('used_at', null);
  const { data, error } = await admin
    .from('employee_invites')
    .insert({
      tenant_id: tenantId,
      email_normalized: email,
      invited_role: 'employee',
      invited_by_user_id: accounts.residential.owner.userId,
      expires_at: expires.toISOString(),
    })
    .select('token')
    .single();
  if (error || !data?.token) throw new Error(error?.message ?? 'Could not insert invite.');
  return data.token;
}

test('employee invite handoff replaces a prior owner session on the tenant host', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const email = `invite.handoff.${Date.now()}@example.test`;
  const token = await insertEmployeeInvite(email);

  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await expect(page.getByRole('link', { name: 'Employees' }).first()).toBeVisible();

  await page.goto(`${apexOrigin}/complete-employee-invite?token=${token}`);
  await expect(page.getByRole('heading', { name: /Join / })).toBeVisible();
  await page.locator('#emp-password').fill(password);
  await page.locator('#emp-confirm').fill(password);
  await page.getByRole('button', { name: 'Create account & open workspace' }).click();

  await expect(page).toHaveURL(
    new RegExp(`^${residentialOrigin.replaceAll('.', '\\.')}/schedule`),
    {
      timeout: 30_000,
    },
  );
  await expect(page).not.toHaveURL(/\/sign-in/);
  await expect(page).not.toHaveURL(/[?&]handoff=/);
  await expect(page.getByRole('heading', { name: 'My jobs' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Employees' })).toHaveCount(0);
  await expect(page.getByText(accounts.residential.owner.displayName)).toHaveCount(0);
});

test('complete-employee-invite warns when a different email is signed in', async ({ page }) => {
  const email = `invite.mismatch.${Date.now()}@example.test`;
  const token = await insertEmployeeInvite(email);
  await page.goto(`${apexOrigin}/complete-employee-invite?token=${token}`);
  await page.getByRole('link', { name: 'sign in' }).click();
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(accounts.residential.owner.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/complete-employee-invite\\?token=${token}`), {
    timeout: 30_000,
  });
  await expect(
    page.getByRole('heading', { name: 'A different account is signed in' }),
  ).toBeVisible();
  await expect(page.getByText(accounts.residential.owner.email).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Link my account to this workspace' })).toHaveCount(
    0,
  );
});

test('a field employee sees a restricted-access notice on an admin route', async ({ page }) => {
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/employees`);
  await expect(page).toHaveURL(/access=restricted/);
  await expect(
    page.getByText('That page is only available to workspace owners and admins.').first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).first().click();
  await expect(
    page.getByText('That page is only available to workspace owners and admins.'),
  ).toHaveCount(0);
});

test('cleaner mobile chrome keeps the last controls above the bottom nav', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);

  await page.goto(`${residentialOrigin}/schedule?employee=me&view=today`);
  await expect(page.getByRole('heading', { name: 'My jobs' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open navigation menu' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Quick navigation' })).toBeVisible();

  await page.goto(`${residentialOrigin}/schedule?employee=me&view=week`);
  const weekLast = page.locator('#main').locator('button, a, input, select').last();
  await weekLast.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const weekBox = await weekLast.boundingBox();
  const navBox = await page.getByRole('navigation', { name: 'Quick navigation' }).boundingBox();
  expect(weekBox && navBox && weekBox.y + weekBox.height <= navBox.y + 1).toBeTruthy();

  await page.goto(`${residentialOrigin}/schedule/miles`);
  await expect(page.getByRole('heading', { name: 'Review miles' })).toBeVisible();
  await expect(
    page
      .locator('p')
      .filter({ hasText: /[A-Z][a-z]{2} \d{1,2}, \d{4}/ })
      .first(),
  ).toBeVisible();
  await expect(page.getByText('Miles only')).toHaveCount(0);
  await expect(page.getByText(/\d{4}-\d{2}-\d{2}/)).toHaveCount(0);
  const addStop = page.getByRole('group', { name: 'Add a stop' });
  await addStop.scrollIntoViewIfNeeded();
  const addStopBox = await addStop.boundingBox();
  const milesNav = await page.getByRole('navigation', { name: 'Quick navigation' }).boundingBox();
  expect(addStopBox && milesNav && addStopBox.y + addStopBox.height <= milesNav.y + 1).toBeTruthy();

  await page.goto(`${residentialOrigin}/settings/account`);
  const accountMain = page.locator('#main');
  await expect(accountMain.getByText('Daily limits').first()).toBeVisible();
  await expect(accountMain.getByText('Longest drive between jobs').first()).toBeVisible();
  const maxJobs = accountMain.getByText('Max jobs per day').first();
  await maxJobs.scrollIntoViewIfNeeded();
  const jobsBox = await maxJobs.boundingBox();
  const accountNav = await page.getByRole('navigation', { name: 'Quick navigation' }).boundingBox();
  expect(jobsBox && accountNav && jobsBox.y + jobsBox.height <= accountNav.y + 1).toBeTruthy();

  await page.goto(`${residentialOrigin}/schedule/time-off`);
  const note = page.getByPlaceholder('Vacation, doctor appointment, or other reason');
  await note.scrollIntoViewIfNeeded();
  const noteBox = await note.boundingBox();
  const timeOffNav = await page.getByRole('navigation', { name: 'Quick navigation' }).boundingBox();
  expect(noteBox && timeOffNav && noteBox.y + noteBox.height <= timeOffNav.y + 1).toBeTruthy();
});

test('tenant sign-in does not prefetch marketing routes that 404 on the workspace host', async ({
  page,
}) => {
  const failed: string[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (
      url.hostname === `${accounts.residential.slug}.lvh.me` &&
      response.status() === 404 &&
      ['/features', '/compare', '/help', '/pricing'].includes(url.pathname)
    ) {
      failed.push(url.pathname);
    }
  });
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(failed).toEqual([]);
});
