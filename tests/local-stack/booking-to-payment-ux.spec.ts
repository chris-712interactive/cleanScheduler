import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const customerOrigin = 'http://my.lvh.me:3000';
const tenantId = accounts.residential.tenantId;
const riley = accounts.residential.customers.riley;

async function keepTrafficLocal(page: Page) {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    const local =
      host === 'localhost' || host === '127.0.0.1' || host === 'lvh.me' || host.endsWith('.lvh.me');
    if (local) return route.continue();
    return route.abort();
  });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

function localAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  if (!url || !key) {
    throw new Error('Local stack Supabase URL and service role are required for this test.');
  }
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('This test only writes the disposable local database.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function visibleMainField(page: Page, selector: string) {
  return page.locator('#main').locator(selector).filter({ visible: true });
}

async function continueWizard(page: Page) {
  await page.getByRole('button', { name: 'Continue' }).click();
}

test('booking confirmation, lead quote handoff, sent quote link, and invoice detail', async ({
  page,
}) => {
  await keepTrafficLocal(page);
  const stamp = Date.now().toString().slice(-7);
  const street = `${stamp} Lead Street`;
  const leadEmail = `lead.${stamp}@example.test`;
  const leadName = `Lead ${stamp}`;
  const admin = localAdmin();

  await admin
    .from('tenants')
    .update({ business_phone: '555-0148', business_email: 'office.residential@example.test' })
    .eq('id', tenantId);

  await page.goto(`${residentialOrigin}/book`);
  await expect(page.getByRole('button', { name: 'Request a quote' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Required fields are marked')).toBeVisible();
  await page.getByLabel(/^Name/).fill(leadName);
  await page.getByLabel(/^Email/).fill(leadEmail);
  await page.getByLabel('Phone').fill('555-0199');
  await page.getByLabel('Service address').fill(street);
  await page.getByLabel('City').fill('Asheville');
  await page.getByLabel('State').fill('NC');
  await page.getByLabel('ZIP').fill('28801');
  await page.getByLabel('Bedrooms').fill('3');
  await page.getByLabel('Bathrooms').fill('2');
  await page.getByLabel('Approx. sq ft').fill('1400');
  await page.getByLabel('Preferred date (optional)').fill('2026-05-20');
  await page.getByLabel('Service type (optional)').selectOption('Standard clean');
  await page.getByLabel(/^How can we help\?/).fill('Please quote a standard clean.');
  await page.getByRole('button', { name: 'Request a quote' }).click();
  await expect(
    page.getByRole('heading', { name: 'Thanks — we received your request' }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(leadEmail)).toBeVisible();
  await expect(page.getByText('Standard clean')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit another request' })).toBeVisible();

  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/settings/website/leads`);
  const leadsMain = page.locator('#main');
  await expect(leadsMain.getByRole('heading', { name: 'Leads', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const leadRow = leadsMain.getByRole('row').filter({ hasText: leadEmail });
  await expect(leadRow.getByText(street)).toBeVisible();
  await expect(leadRow.getByText('Service: Standard clean')).toBeVisible();
  await expect(leadRow.getByText('Please quote a standard clean.')).toBeVisible();
  await leadRow.getByRole('link', { name: 'Create quote' }).click();
  await expect(page).toHaveURL(/\/quotes\/new\?lead=/, { timeout: 30_000 });
  await expect(page.locator('#main').getByRole('heading', { name: 'New quote' })).toBeVisible();
  await expect(visibleMainField(page, '#inline_customer_email')).toHaveValue(leadEmail);
  await expect(visibleMainField(page, '#new_inline_property_address_line1')).toHaveValue(street);

  const customersBefore = await admin
    .from('customers')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId);
  expect(customersBefore.error).toBeNull();

  await page.goto(`${residentialOrigin}/quotes/new`);
  await expect(page.getByRole('heading', { name: 'New quote' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('radio', { name: 'New customer' }).first().check();
  await visibleMainField(page, '#quote_title').fill(`Reuse ${stamp}`);
  await visibleMainField(page, '#inline_customer_first_name').fill(riley.firstName);
  await visibleMainField(page, '#inline_customer_last_name').fill(riley.lastName);
  await visibleMainField(page, '#inline_customer_email').fill(riley.email.toUpperCase());
  await expect(page.getByText(/already uses this email/i)).toBeVisible();
  await visibleMainField(page, '#new_inline_property_address_line1').fill('1 Home Street');
  await visibleMainField(page, '#new_inline_property_city').fill('Asheville');
  await visibleMainField(page, '#new_inline_property_state').fill('NC');
  await visibleMainField(page, '#new_inline_property_postal_code').fill('28801');
  await continueWizard(page);
  await continueWizard(page);
  await continueWizard(page);
  await visibleMainField(page, '[aria-label="Job type"]').selectOption({ index: 1 });
  await visibleMainField(page, 'input[name="line_amount"]').fill('90.00');
  await continueWizard(page);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page).toHaveURL(new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`), {
    timeout: 30_000,
  });

  const customersAfter = await admin
    .from('customers')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId);
  expect(customersAfter.error).toBeNull();
  expect(customersAfter.count).toBe(customersBefore.count);

  const rileyQuotes = await admin
    .from('tenant_quotes')
    .select('id, customer_id, title')
    .eq('tenant_id', tenantId)
    .eq('title', `Reuse ${stamp}`);
  expect(rileyQuotes.error).toBeNull();
  expect(rileyQuotes.data?.[0]?.customer_id).toBe(riley.id);

  const stage = await admin
    .from('tenant_quote_pipeline_stages')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('system_status', 'sent')
    .maybeSingle();
  expect(stage.error).toBeNull();
  const sentTitle = `Copy link ${stamp}`;
  const quoteInsert = await admin
    .from('tenant_quotes')
    .insert({
      tenant_id: tenantId,
      customer_id: riley.id,
      property_id: accounts.residential.properties.home.id,
      title: sentTitle,
      status: 'sent',
      amount_cents: 12000,
      pipeline_stage_id: stage.data!.id,
    })
    .select('id')
    .single();
  expect(quoteInsert.error).toBeNull();
  await page.goto(`${residentialOrigin}/quotes/${quoteInsert.data!.id}`);
  const quoteMain = page.locator('#main');
  await expect(quoteMain.getByRole('heading', { name: sentTitle })).toBeVisible({
    timeout: 30_000,
  });
  await expect(quoteMain.getByRole('button', { name: 'Copy customer link' })).toBeVisible();
  await expect(quoteMain.getByText('Created')).toBeVisible();

  const invoiceId = randomUUID();
  const invoiceInsert = await admin.from('tenant_invoices').insert({
    id: invoiceId,
    tenant_id: tenantId,
    customer_id: riley.id,
    title: `Portal invoice ${stamp}`,
    status: 'open',
    amount_cents: 15000,
    due_date: '2026-05-22T16:00:00.000Z',
    line_items: [{ label: 'Standard clean', amountCents: 15000, kind: 'base' }],
  });
  expect(invoiceInsert.error).toBeNull();

  await signIn(page, customerOrigin, accounts.residential.portalUser.email);
  await page.goto(`${customerOrigin}/invoices/${invoiceId}`);
  const invoiceMain = page.locator('#main');
  await expect(invoiceMain.getByRole('heading', { name: `Portal invoice ${stamp}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(invoiceMain.getByText('Standard clean: $150.00')).toBeVisible();
  await expect(invoiceMain.getByText(/^Due /)).toBeVisible();
  await expect(invoiceMain.getByText('Promotions & credit')).toHaveCount(0);
  await expect(
    invoiceMain.getByText(/Online card payments aren't available for this invoice/),
  ).toBeVisible();
  await expect(invoiceMain.getByText(/555-0148|office.residential@example.test/)).toBeVisible();
});
