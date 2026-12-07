import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const visitId = accounts.residential.visitId;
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
    .eq('visit_id', visitId)
    .eq('tenant_id', tenantId);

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
});
