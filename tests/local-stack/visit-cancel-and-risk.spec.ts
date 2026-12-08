import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const shots = 'test-results/local-stack';
const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const tenantId = accounts.residential.tenantId;
const riskVisitId = accounts.residential.visitId;
const cancelVisitId = '11111111-1111-4111-8111-111111111799';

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

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

async function signIn(page: Page) {
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(accounts.residential.owner.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('at-risk visits stay on the schedule and a cancellation alerts the office', async ({
  page,
}) => {
  const admin = localAdmin();
  const { error: riskError } = await admin
    .from('tenant_scheduled_visits')
    .update({ schedule_risk: 'payment_failed', status: 'scheduled' })
    .eq('id', riskVisitId)
    .eq('tenant_id', tenantId);
  if (riskError) throw new Error(riskError.message);
  const { data: riskVisit, error: riskReadError } = await admin
    .from('tenant_scheduled_visits')
    .select('starts_at')
    .eq('id', riskVisitId)
    .eq('tenant_id', tenantId)
    .single();
  if (riskReadError || !riskVisit) throw new Error(riskReadError?.message ?? 'Missing risk visit.');
  const riskDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: accounts.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(riskVisit.starts_at));

  const starts = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const ends = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000).toISOString();
  const { error: insertError } = await admin.from('tenant_scheduled_visits').upsert(
    {
      id: cancelVisitId,
      tenant_id: tenantId,
      customer_id: accounts.residential.customers.riley.id,
      property_id: accounts.residential.properties.home.id,
      title: 'Cancel alert QA',
      starts_at: starts,
      ends_at: ends,
      status: 'scheduled',
      visit_purpose: 'service',
    },
    { onConflict: 'id' },
  );
  if (insertError) throw new Error(insertError.message);

  try {
    await signIn(page);
    await page.goto(`${residentialOrigin}/`);
    await expect(page.getByRole('link', { name: /at-risk visit/i })).toBeVisible();
    await shot(page, 'at-risk-dashboard');

    await page.goto(`${residentialOrigin}/schedule?date=${riskDate}&view=day`);
    await expect(page.getByText('At risk · payment failed').first()).toBeVisible();
    await shot(page, 'at-risk-schedule');

    await page.goto(`${residentialOrigin}/schedule/${riskVisitId}`);
    await page.getByRole('button', { name: 'Clear at risk' }).click();
    await page.goto(`${residentialOrigin}/schedule?date=${riskDate}&view=day`);
    await expect(page.getByText('At risk · payment failed')).toHaveCount(0);

    await page.goto(`${residentialOrigin}/schedule/${cancelVisitId}`);
    const who = page.getByLabel('Who cancelled');
    if ((await who.count()) > 0) await who.selectOption('company');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    // The visit URL already contains /schedule, so wait until the redirect is the index.
    await expect(page).toHaveURL(/\/schedule\/?$/, { timeout: 30_000 });
    const alerts = page.getByRole('region', { name: 'Visit alerts' });
    await expect(alerts).toBeVisible({ timeout: 30_000 });
    await expect(alerts).toContainText('Visit cancelled: Cancel alert QA');
    await expect(alerts).toContainText('No cleaner was assigned');
    await expect(alerts).not.toContainText('The assigned cleaner and the customer are notified');
    await shot(page, 'visit-cancelled-alert');
  } finally {
    await admin
      .from('tenant_scheduled_visits')
      .update({ schedule_risk: null })
      .eq('id', riskVisitId)
      .eq('tenant_id', tenantId);
    await admin.from('tenant_visit_alerts').delete().eq('visit_id', cancelVisitId);
    await admin.from('tenant_scheduled_visits').delete().eq('id', cancelVisitId);
  }
});
