import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const visitId = accounts.residential.visitId;
const westVisitId = '11111111-1111-4111-8111-111111111405';
const customerId = accounts.residential.customers.riley.id;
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

test('owner logs a complaint and sees it on quality and profit', async ({ page }) => {
  const admin = localAdmin();
  await admin
    .from('tenant_visit_quality_events')
    .delete()
    .eq('tenant_id', tenantId)
    .in('visit_id', [visitId, westVisitId]);

  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(accounts.residential.owner.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });

  await page.goto(`${residentialOrigin}/schedule/${visitId}`);
  const form = page.getByRole('form', { name: 'Log quality' });
  await expect(form).toBeVisible();
  await form.getByLabel('Note').fill('Missed the baseboards');
  await form.getByRole('button', { name: 'Log complaint' }).click();
  await expect(form.getByRole('status')).toHaveText('Complaint saved.', { timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Complaints', exact: true })).toContainText(
    'Missed the baseboards',
  );
  await expect
    .poll(
      async () => {
        const { count, error } = await admin
          .from('tenant_visit_quality_events')
          .select('id', { count: 'exact', head: true })
          .eq('visit_id', visitId)
          .eq('tenant_id', tenantId)
          .eq('kind', 'complaint');
        if (error) throw new Error(error.message);
        return count ?? 0;
      },
      { timeout: 30_000 },
    )
    .toBe(1);

  await page.goto(`${residentialOrigin}/reports/quality`);
  const summary = page.getByRole('region', { name: 'Quality summary' });
  await expect(summary.getByRole('row', { name: /Complaints/ })).toContainText('1');
  const clients = page.getByRole('region', { name: 'By client' });
  await expect(clients).toContainText('Riley Example');
  await expect(clients).toContainText('1');
  await expect(page.getByRole('region', { name: 'By cleaner' })).toBeVisible();

  await page.goto(`${residentialOrigin}/reports/quality?from=2026-02-31&to=2026-03-01`);
  await expect(page.getByRole('alert').filter({ hasText: 'real calendar date' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Quality summary' })).toHaveCount(0);

  const { error: westInsertError } = await admin.from('tenant_visit_quality_events').insert({
    tenant_id: tenantId,
    visit_id: westVisitId,
    customer_id: customerId,
    kind: 'complaint',
    note: 'West gate code',
  });
  if (westInsertError) throw new Error(westInsertError.message);

  await page.goto(`${residentialOrigin}/customers/${customerId}`);
  const complaints = page.getByRole('region', { name: 'Complaints', exact: true });
  await expect(complaints).toContainText('Missed the baseboards');
  await expect(complaints).toContainText('West gate code');
  const home = page.locator('details', { hasText: 'Riley home' });
  await expect(home).toContainText('1 complaint');
  await expect(home).toContainText('Missed the baseboards');
  const west = page.locator('details', { hasText: 'Riley west' });
  await expect(west).toContainText('1 complaint');
  await expect(west).toContainText('West gate code');
  await expect(home).not.toContainText('West gate code');

  await page.context().clearCookies();
  await page.goto(`${residentialOrigin}/sign-in`);
  await page.getByLabel('Email').fill(accounts.residential.cleaner.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });

  await page.goto(`${residentialOrigin}/schedule/${visitId}`);
  await expect(page.getByRole('button', { name: 'Log complaint' })).toHaveCount(0);
  const fieldComplaints = page.getByRole('region', { name: 'Complaints', exact: true });
  await expect(fieldComplaints).toContainText('Missed the baseboards');
  await expect(fieldComplaints).not.toContainText('West gate code');

  await page.goto(`${residentialOrigin}/schedule/${westVisitId}`);
  await expect(page.getByRole('region', { name: 'Complaints', exact: true })).toContainText(
    'West gate code',
  );
  await expect(page.getByRole('region', { name: 'Complaints', exact: true })).not.toContainText(
    'Missed the baseboards',
  );
  await expect(page.getByRole('button', { name: 'Log complaint' })).toHaveCount(0);
});
