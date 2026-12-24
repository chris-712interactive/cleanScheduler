import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const customerOrigin = 'http://my.lvh.me:3000';
const quotesBoardUrl = new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`);

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

function localAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

/** Quote pages render one field. A Next streaming leftover can leave a hidden copy with the same id. */
function visibleMainField(page: Page, selector: string) {
  return page.locator('#main').locator(selector).filter({ visible: true });
}

test('editing a pending quote creates a new version, resends, and supersedes the old customer link', async ({
  page,
}) => {
  const stamp = Date.now().toString().slice(-7);
  const title = `Pending version ${stamp}`;
  const admin = localAdmin();
  const tenantId = accounts.residential.tenantId;
  const customerId = accounts.residential.customers.riley.id;
  const propertyId = accounts.residential.properties.home.id;

  const stage = await admin
    .from('tenant_quote_pipeline_stages')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('system_status', 'sent')
    .maybeSingle();
  expect(stage.error).toBeNull();
  expect(stage.data?.id).toBeTruthy();

  const quoteInsert = await admin
    .from('tenant_quotes')
    .insert({
      tenant_id: tenantId,
      customer_id: customerId,
      property_id: propertyId,
      title,
      status: 'sent',
      amount_cents: 12000,
      pipeline_stage_id: stage.data!.id,
    })
    .select('id, version_number, quote_group_id')
    .single();
  expect(quoteInsert.error).toBeNull();
  const priorQuoteId = quoteInsert.data!.id;
  expect(quoteInsert.data!.version_number).toBe(1);

  const lineInsert = await admin.from('tenant_quote_line_items').insert({
    quote_id: priorQuoteId,
    tenant_id: tenantId,
    sort_order: 0,
    service_label: 'Standard clean',
    frequency: 'one_time',
    amount_cents: 12000,
  });
  expect(lineInsert.error).toBeNull();

  try {
    await signIn(page, residentialOrigin, accounts.residential.owner.email);
    await page.goto(`${residentialOrigin}/quotes/${priorQuoteId}`);
    await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Version 1/).first()).toBeVisible();
    await visibleMainField(page, '#edit_quote_title').fill(`${title} updated`);
    await visibleMainField(page, '[aria-label="Job type"]').selectOption({ index: 1 });
    await page
      .locator('#main')
      .getByRole('button', { name: 'Save changes' })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });
    await expect(page.getByText(/v2/).first()).toBeVisible();

    const prior = await admin
      .from('tenant_quotes')
      .select('id, status, version_number, superseded_by_quote_id, quote_group_id')
      .eq('id', priorQuoteId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    expect(prior.error).toBeNull();
    expect(prior.data?.superseded_by_quote_id).toBeTruthy();
    const nextQuoteId = prior.data!.superseded_by_quote_id as string;

    const next = await admin
      .from('tenant_quotes')
      .select('id, title, status, version_number, quote_group_id, supersedes_quote_id')
      .eq('id', nextQuoteId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    expect(next.data?.version_number).toBe(2);
    expect(next.data?.status).toBe('sent');
    expect(next.data?.title).toBe(`${title} updated`);
    expect(next.data?.quote_group_id).toBe(prior.data?.quote_group_id);
    expect(next.data?.supersedes_quote_id).toBe(priorQuoteId);

    const resent = await admin
      .from('tenant_quote_create_requests')
      .select('idempotency_key, quote_id, follow_ups')
      .eq('tenant_id', tenantId)
      .eq('quote_id', nextQuoteId);
    expect(resent.error).toBeNull();
    expect((resent.data ?? []).length).toBeGreaterThan(0);

    await page.goto(`${residentialOrigin}/quotes/${nextQuoteId}`);
    await expect(page.getByText(/Version 2/).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'v1' })).toBeVisible();

    await signIn(page, customerOrigin, accounts.residential.portalUser.email);
    await page.goto(`${customerOrigin}/quotes/${priorQuoteId}`);
    await expect(
      page
        .locator('#main')
        .getByText(/replaced by a newer version/i)
        .filter({ visible: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Accept quote' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Decline' })).toHaveCount(0);
    await expect(
      page
        .locator('#main')
        .getByRole('link', { name: 'Open the updated quote' })
        .filter({ visible: true }),
    ).toBeVisible();

    await page
      .locator('#main')
      .getByRole('link', { name: 'Open the updated quote' })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`/quotes/${nextQuoteId}`));
    await expect(page.getByRole('heading', { name: `${title} updated` })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept quote' })).toBeVisible();
  } finally {
    const newer = await admin
      .from('tenant_quotes')
      .select('superseded_by_quote_id')
      .eq('id', priorQuoteId)
      .maybeSingle();
    const nextId = newer.data?.superseded_by_quote_id;
    if (nextId) {
      await admin.from('tenant_quote_line_items').delete().eq('quote_id', nextId);
      await admin
        .from('tenant_quotes')
        .update({ superseded_by_quote_id: null })
        .eq('id', priorQuoteId);
      await admin.from('tenant_quotes').delete().eq('id', nextId);
    }
    await admin.from('tenant_quote_line_items').delete().eq('quote_id', priorQuoteId);
    await admin.from('tenant_quotes').delete().eq('id', priorQuoteId);
  }
});
