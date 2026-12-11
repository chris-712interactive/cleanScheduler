import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';
import { createVisitRatingToken } from '../../lib/visits/visitRatingToken';

const tenantId = accounts.residential.tenantId;
const customerId = accounts.residential.customers.riley.id;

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

test('a public star link records one rating and then says the link was used', async ({ page }) => {
  const admin = localAdmin();
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const issued = createVisitRatingToken(secret);
  const visitId = randomUUID();
  const starts = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const ends = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const visit = await admin.from('tenant_scheduled_visits').insert({
    id: visitId,
    tenant_id: tenantId,
    customer_id: customerId,
    title: 'Rating QA visit',
    starts_at: starts,
    ends_at: ends,
    status: 'completed',
    visit_purpose: 'service',
    completed_at: ends,
  });
  expect(visit.error).toBeNull();

  const token = await admin.from('tenant_visit_rating_tokens').insert({
    tenant_id: tenantId,
    visit_id: visitId,
    customer_id: customerId,
    token_hash: issued.tokenHash,
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });
  expect(token.error).toBeNull();

  const url = `http://lvh.me:3000/rate/${issued.token}?stars=4`;
  expect(url).not.toContain(tenantId);
  expect(url).not.toContain(visitId);

  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'How did we do?' })).toBeVisible();
  await page.getByRole('button', { name: 'Save rating' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();
  await expect(page.getByLabel('Comment (optional)')).toBeVisible();

  const { count } = await admin
    .from('tenant_visit_ratings')
    .select('id', { count: 'exact', head: true })
    .eq('visit_id', visitId);
  expect(count).toBe(1);

  await page.context().clearCookies();
  await page.goto(url);
  await expect(page.getByText('This rating link was already used.')).toBeVisible();

  await admin.from('tenant_scheduled_visits').delete().eq('id', visitId);
});
