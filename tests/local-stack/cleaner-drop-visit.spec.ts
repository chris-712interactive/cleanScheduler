import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const dropVisit = accounts.residential.visits.find((visit) => visit.title === 'Route west');

function localAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  if (!url || !key) {
    throw new Error('Local stack Supabase URL and service role are required for this test.');
  }
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('This test only reads the disposable local database.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function visitRow(id: string) {
  const admin = localAdmin();
  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .select('status, staffing_status')
    .eq('id', id)
    .eq('tenant_id', accounts.residential.tenantId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const { data: assignees, error: assigneeError } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('user_id')
    .eq('visit_id', id);
  if (assigneeError) throw new Error(assigneeError.message);
  return { visit: data, assigneeIds: (assignees ?? []).map((row) => row.user_id) };
}

async function setStaffing(id: string, staffing: 'assigned' | 'needs_staffing') {
  const { error } = await localAdmin()
    .from('tenant_scheduled_visits')
    .update({ staffing_status: staffing })
    .eq('id', id)
    .eq('tenant_id', accounts.residential.tenantId);
  if (error) throw new Error(error.message);
}

async function restoreAssignee(id: string, userId: string) {
  const { error } = await localAdmin()
    .from('tenant_scheduled_visit_assignees')
    .upsert({ visit_id: id, user_id: userId }, { onConflict: 'visit_id,user_id' });
  if (error) throw new Error(error.message);
}

async function signIn(page: Page, email: string) {
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('last assignee dropping a visit keeps it scheduled and opens today', async ({ page }) => {
  if (!dropVisit?.id) throw new Error('Route west is not in the local-stack seed.');
  const cleanerId = accounts.residential.cleaner.userId;
  const before = await visitRow(dropVisit.id);
  expect(before.visit?.status).toBe('scheduled');
  expect(before.assigneeIds).toEqual([cleanerId]);
  const originalStaffing =
    before.visit?.staffing_status === 'assigned' ? 'assigned' : 'needs_staffing';
  await setStaffing(dropVisit.id, 'assigned');

  try {
    await signIn(page, accounts.residential.cleaner.email);
    await page.goto(`${residentialOrigin}/schedule/${dropVisit.id}`);
    await expect(page.getByRole('button', { name: "I can't take this visit" })).toBeVisible();
    await page.getByRole('button', { name: "I can't take this visit" }).click();

    await expect(page).toHaveURL(/\/schedule\?/, { timeout: 30_000 });
    const landed = new URL(page.url());
    expect(landed.pathname).toBe('/schedule');
    expect(landed.searchParams.get('employee')).toBe('me');
    expect(landed.searchParams.get('view')).toBe('today');
    expect(landed.searchParams.get('dropped')).toBe('1');
    expect(landed.searchParams.get('access')).toBeNull();
    await expect(
      page.getByText('You are off this visit. The office has been told.', { exact: true }).first(),
    ).toBeVisible();

    const after = await visitRow(dropVisit.id);
    expect(after.visit).toMatchObject({ status: 'scheduled', staffing_status: 'needs_staffing' });
    expect(after.assigneeIds).toEqual([]);

    await signIn(page, accounts.residential.owner.email);
    await page.goto(`${residentialOrigin}/schedule/${dropVisit.id}`);
    // The overview contains more than one Scheduled pill. This is the status
    // that sits beside When on the Route west visit, not another pill on the page.
    const overview = page
      .locator('#main')
      .getByText('Route west', { exact: true })
      .locator('xpath=ancestor::header[1]/following::*[@aria-label="Appointment overview"][1]');
    const status = overview
      .getByText('When', { exact: true })
      .locator('xpath=ancestor::*[1]/preceding-sibling::*[@data-tone][1]');
    await expect(status).toBeVisible();
    await expect(status).toHaveText('Scheduled');
    await expect(overview.getByText('Unassigned', { exact: true })).toBeVisible();
  } finally {
    await restoreAssignee(dropVisit.id, cleanerId);
    await setStaffing(dropVisit.id, originalStaffing);
  }
});
