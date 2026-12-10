import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';
import { parseTenantDatetimeLocalToIso } from '../../lib/datetime/parseTenantDatetimeLocal';

const shots = 'test-results/local-stack';
const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const overlapRuleId = '11111111-1111-4111-8111-111111111799';

function workspaceDayKey(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** Matches the seeded series: the next Monday, never today. */
function nextSeriesMonday(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const index = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(value('weekday'));
  const daysUntilMonday = (8 - index) % 7 || 7;
  const date = new Date(
    Date.UTC(
      Number(value('year')),
      Number(value('month')) - 1,
      Number(value('day')) + daysUntilMonday,
    ),
  );
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

async function signIn(page: Page, email: string) {
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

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

test('owner edits a repeating visit from the schedule', async ({ page }) => {
  const monday = nextSeriesMonday(accounts.timeZone);
  const anchor = parseTenantDatetimeLocalToIso(`${monday}T15:00`, accounts.timeZone);
  if (!anchor) throw new Error('Could not place the overlap series.');
  const admin = localAdmin();
  const { error: insertError } = await admin.from('recurring_appointment_rules').insert({
    id: overlapRuleId,
    tenant_id: accounts.residential.tenantId,
    customer_id: accounts.residential.customers.riley.id,
    property_id: accounts.residential.properties.home.id,
    title: 'Overlap QA block',
    rrule_definition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
    anchor_starts_at: anchor,
    visit_duration_minutes: 60,
    horizon_days: 60,
    is_active: true,
  });
  if (insertError) throw new Error(insertError.message);

  try {
    await signIn(page, accounts.residential.owner.email);
    await page.goto(
      `${residentialOrigin}/schedule?date=${workspaceDayKey(accounts.timeZone)}&view=day`,
    );
    await expect(page.getByRole('button', { name: 'Edit repeating visit' })).toHaveCount(0);

    await page.goto(`${residentialOrigin}/schedule?date=${monday}&view=day`);
    const edit = page.getByRole('button', { name: 'Edit repeating visit' });
    await expect(edit).toBeVisible();
    await edit.click();

    const panel = page.getByRole('dialog', { name: 'Edit visit' });
    await expect(panel.getByText('Riley Example')).toBeVisible();
    const start = panel.locator('#visit_edit_starts_at');
    const end = panel.locator('#visit_edit_ends_at');
    const originalStart = await start.inputValue();
    const originalEnd = await end.inputValue();
    const date = originalStart.slice(0, 10);
    await start.fill(`${date}T15:00`);
    await end.fill(`${date}T16:00`);
    await panel.getByRole('button', { name: 'Save time' }).click();

    const scope = page.getByRole('dialog', { name: 'Edit repeating visit' });
    await expect(scope).toBeVisible();
    await expect(scope.getByRole('region', { name: 'Visits in the next 60 days' })).toBeVisible();
    await scope.getByRole('button', { name: 'This and future visits' }).click();
    await expect(panel.getByRole('alert')).toContainText(
      'already has an active series "Overlap QA block" with a visit in the same time slot',
    );
    await shot(page, 'schedule-recurring-edit-blocked');
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);

    await edit.click();
    const again = page.getByRole('dialog', { name: 'Edit visit' });
    const againStart = again.locator('#visit_edit_starts_at');
    const againDate = (await againStart.inputValue()).slice(0, 10);
    await againStart.fill(`${againDate}T20:00`);
    await again.locator('#visit_edit_ends_at').fill(`${againDate}T21:00`);
    await again.getByRole('button', { name: 'Save time' }).click();
    const scopeAgain = page.getByRole('dialog', { name: 'Edit repeating visit' });
    await expect(
      scopeAgain.getByRole('region', { name: 'Visits in the next 60 days' }),
    ).toBeVisible();
    await scopeAgain.getByRole('button', { name: 'This and future visits' }).click();
    await expect(page.getByText('Visit time saved.', { exact: true })).toBeVisible();
    await again.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('link', { name: /Riley Example,\s*8:00\s*PM/ })).toBeVisible();
    await shot(page, 'schedule-recurring-edit-saved');
    await edit.click();
    const restore = page.getByRole('dialog', { name: 'Edit visit' });
    await restore.locator('#visit_edit_starts_at').fill(originalStart);
    await restore.locator('#visit_edit_ends_at').fill(originalEnd);
    await restore.getByRole('button', { name: 'Save time' }).click();
    await page
      .getByRole('dialog', { name: 'Edit repeating visit' })
      .getByRole('button', { name: 'This and future visits' })
      .click();
    await expect(restore.locator('#visit_edit_starts_at')).toHaveValue(originalStart);
    await restore.getByRole('button', { name: 'Close' }).click();
    const [hourText, minuteText] = originalStart.slice(11, 16).split(':');
    const hour = Number(hourText);
    const shown = `${hour % 12 || 12}:${minuteText}`;
    await expect(
      page.getByRole('link', { name: new RegExp(`Riley Example,\\s*${shown}\\s*PM`) }),
    ).toBeVisible();
  } finally {
    const { error: deleteError } = await admin
      .from('recurring_appointment_rules')
      .delete()
      .eq('id', overlapRuleId);
    if (deleteError) throw new Error(deleteError.message);
  }
});

test('a field employee cannot edit a repeating visit from the schedule', async ({ page }) => {
  const monday = nextSeriesMonday(accounts.timeZone);
  await signIn(page, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/schedule?date=${monday}&view=day`);
  await expect(page.getByRole('link', { name: /Riley Example/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit repeating visit' })).toHaveCount(0);
  await shot(page, 'schedule-recurring-edit-field');
});
