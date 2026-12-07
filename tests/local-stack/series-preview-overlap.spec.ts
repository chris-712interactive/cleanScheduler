import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const shots = 'test-results/local-stack';
const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;

test.use({ timezoneId: accounts.timeZone });

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

function nextMondayAtSix(): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: accounts.timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const weekday = value('weekday');
  const index = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday);
  const daysUntilMonday = (8 - index) % 7 || 7;
  const year = Number(value('year'));
  const month = Number(value('month'));
  const day = Number(value('day'));
  const date = new Date(Date.UTC(year, month - 1, day + daysUntilMonday));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}T18:00`;
}

test('series preview lists the next 60 days and blocks an overlapping series', async ({ page }) => {
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(accounts.residential.owner.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });

  await page.goto(`${residentialOrigin}/schedule/recurring`);
  const main = page.locator('#main');
  const existing = main.getByRole('region', { name: 'Visits in the next 60 days' }).nth(1);
  await expect(existing).toBeVisible();
  await expect(existing).toContainText('Drew Cleaner');
  await expect(existing.getByRole('listitem').first()).toBeVisible();
  await shot(page, 'series-preview-existing');

  await main.locator('select[name="customer_id"]').selectOption({ label: 'Riley Example' });
  await main.getByLabel('Job price per visit (USD)').fill('120.00');
  await main.locator('input[name="starts_at"]').first().fill(nextMondayAtSix());
  const createPreview = main.getByRole('region', { name: 'Visits in the next 60 days' }).first();
  await expect(createPreview).toContainText('Unassigned');
  await expect(createPreview.getByRole('listitem').first()).toBeVisible();

  await main.getByRole('button', { name: 'Save rule' }).click();
  const overlap = page
    .getByLabel('Notifications (F8)')
    .getByText(/already has an active series "Weekly QA clean" with a visit in the same time slot/);
  await expect(overlap).toBeVisible();
  await expect(overlap).toContainText('same time slot');
  await shot(page, 'series-overlap-blocked');
});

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

test('a field employee removed from a visit gets no series preview', async ({ page }) => {
  const visitId = accounts.residential.recurring.thisVisitId;
  const cleanerId = accounts.residential.cleaner.userId;
  const admin = localAdmin();
  const { error: removeError } = await admin
    .from('tenant_scheduled_visit_assignees')
    .delete()
    .eq('visit_id', visitId)
    .eq('user_id', cleanerId);
  if (removeError) throw new Error(removeError.message);

  try {
    await page.goto(`${residentialOrigin}/sign-in`);
    await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
    await page.getByLabel('Email').fill(accounts.residential.cleaner.email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });

    const response = await page.request.get(
      `${residentialOrigin}/api/tenant/schedule/series-preview?visit_id=${visitId}`,
    );
    const body = (await response.json()) as { visits?: unknown[]; note?: string | null };
    expect(body.visits ?? []).toEqual([]);
    expect(JSON.stringify(body)).not.toContain('Drew');
    expect(body.note ?? null).toBeNull();
  } finally {
    const { error: restoreError } = await admin
      .from('tenant_scheduled_visit_assignees')
      .upsert({ visit_id: visitId, user_id: cleanerId }, { onConflict: 'visit_id,user_id' });
    if (restoreError) throw new Error(restoreError.message);
  }
});
