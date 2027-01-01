import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const customerOrigin = 'http://my.lvh.me:3000';
const marketingOrigin = 'http://lvh.me:3000';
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

test('accepted customer quote shows next steps and portal links', async ({ page }) => {
  await keepTrafficLocal(page);
  const admin = localAdmin();
  const stamp = Date.now().toString().slice(-7);
  const title = `Accepted next ${stamp}`;

  const stage = await admin
    .from('tenant_quote_pipeline_stages')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('system_status', 'accepted')
    .maybeSingle();
  expect(stage.error).toBeNull();

  const quoteInsert = await admin
    .from('tenant_quotes')
    .insert({
      tenant_id: tenantId,
      customer_id: riley.id,
      property_id: accounts.residential.properties.home.id,
      title,
      status: 'accepted',
      amount_cents: 15000,
      accepted_at: '2026-05-21T16:00:00.000Z',
      is_locked: true,
      pipeline_stage_id: stage.data!.id,
    })
    .select('id')
    .single();
  expect(quoteInsert.error).toBeNull();

  const signInsert = await admin.from('tenant_quote_acceptance_e_signatures').insert({
    quote_id: quoteInsert.data!.id,
    signature_kind: 'typed_name',
    typed_full_name: 'Riley Example',
    preferred_payment_method: 'cash',
  });
  expect(signInsert.error).toBeNull();

  await signIn(page, customerOrigin, accounts.residential.portalUser.email);
  await page.goto(`${customerOrigin}/quotes/${quoteInsert.data!.id}`);
  const main = page.locator('#main');
  await expect(main.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByRole('heading', { name: 'What happens next' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Schedule' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Messages' })).toBeVisible();
  await expect(main.getByText(/Cash/)).toBeVisible();
});

test('lead quote prefill keeps lead home size and notes over an older consultation', async ({
  page,
}) => {
  await keepTrafficLocal(page);
  const admin = localAdmin();
  const stamp = Date.now().toString().slice(-7);
  const email = `lead.consult.${stamp}@example.test`;
  const identityId = randomUUID();
  const customerId = randomUUID();
  const propertyId = randomUUID();
  const visitId = randomUUID();
  const leadId = randomUUID();
  const street = `${stamp} Consult Street`;

  const identityInsert = await admin.from('customer_identities').insert({
    id: identityId,
    email,
    first_name: 'Morgan',
    last_name: 'Lead',
    full_name: 'Morgan Lead',
  });
  expect(identityInsert.error).toBeNull();
  const customerInsert = await admin.from('customers').insert({
    id: customerId,
    tenant_id: tenantId,
    customer_identity_id: identityId,
    status: 'active',
  });
  expect(customerInsert.error).toBeNull();
  const propertyInsert = await admin.from('tenant_customer_properties').insert({
    id: propertyId,
    tenant_id: tenantId,
    customer_id: customerId,
    label: 'Morgan home',
    property_kind: 'residential',
    address_line1: street,
    city: 'Asheville',
    state: 'NC',
    postal_code: '28801',
    is_primary: true,
    latitude: 35.6,
    longitude: -82.4,
    geocode_status: 'ok',
    geocode_source: 'census',
    geocode_accuracy: 'address:L',
    geocoded_at: new Date().toISOString(),
  });
  expect(propertyInsert.error).toBeNull();

  const visitInsert = await admin.from('tenant_scheduled_visits').insert({
    id: visitId,
    tenant_id: tenantId,
    customer_id: customerId,
    property_id: propertyId,
    title: 'Older consultation',
    starts_at: '2026-01-10T15:00:00.000Z',
    ends_at: '2026-01-10T16:00:00.000Z',
    status: 'completed',
    visit_purpose: 'consultation',
    consultation_intake: {
      propertyKind: 'residential',
      serviceRequested: 'recurring',
      frequency: 'weekly',
      sqft: 2500,
      bedrooms: 4,
      bathrooms: 2.5,
      stories: 2,
      areasInScope: 'Kitchen',
      areasOutOfScope: 'Windows',
      addons: [],
      floorTypes: [],
    },
  });
  expect(visitInsert.error).toBeNull();

  const leadInsert = await admin.from('tenant_marketing_leads').insert({
    id: leadId,
    tenant_id: tenantId,
    name: 'Morgan Lead',
    email,
    phone: '555-0111',
    message:
      'Please quote a one-time standard clean.\n\nPreferred date: 2026-06-02\nBedrooms: 3\nBathrooms: 2\nApproximate sq ft: 1400',
    service_address_line1: street,
    service_city: 'Asheville',
    service_state: 'NC',
    service_postal_code: '28801',
    service_interest: 'Standard clean',
    status: 'new',
  });
  expect(leadInsert.error).toBeNull();

  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/quotes/new?lead=${leadId}`);
  await expect(page.locator('#main').getByRole('heading', { name: 'New quote' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(visibleMainField(page, '#quote_property_bedrooms')).toHaveValue('3');
  await expect(visibleMainField(page, '#quote_property_bathrooms')).toHaveValue('2');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(visibleMainField(page, 'select[name="line_frequency"]')).toHaveValue('one_time');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(visibleMainField(page, '#office_notes')).toHaveValue(
    /Please quote a one-time standard clean/,
  );
  await expect(visibleMainField(page, '#office_notes')).not.toHaveValue(/Recurring maintenance/);
});

test('start-trial step 3 shows password rules and a show hide toggle', async ({ page }) => {
  await keepTrafficLocal(page);
  const stamp = Date.now().toString().slice(-7);
  await page.goto(`${marketingOrigin}/start-trial`);
  await expect(page.getByRole('heading', { name: /start your 7-day free trial/i })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel(/Business name/).fill(`Trial ${stamp}`);
  await page.getByLabel(/Your web address/).fill(`trial${stamp}`);
  await expect(page.getByText(/available/i)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('First name').fill('Taylor');
  await page.getByLabel('Last name').fill('Owner');
  await page.getByLabel('Owner email').fill(`trial.${stamp}@example.test`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Use at least 8 characters.')).toBeVisible();
  await expect(page.getByText('Password and confirmation must match.')).toBeVisible();
  const passwordField = page.locator('#password');
  await expect(passwordField).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show' }).first().click();
  await expect(passwordField).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide' }).first().click();
  await expect(passwordField).toHaveAttribute('type', 'password');
});

test('unpublished tenant site uses the business name and book link', async ({ page }) => {
  await keepTrafficLocal(page);
  const admin = localAdmin();

  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await page.goto(`${residentialOrigin}/settings/website`);
  await expect(page.getByRole('heading', { name: 'Website' })).toBeVisible({ timeout: 30_000 });

  const previous = await admin
    .from('tenant_marketing_site_settings')
    .select('is_published')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  expect(previous.error).toBeNull();

  const unpublished = await admin
    .from('tenant_marketing_site_settings')
    .update({ is_published: false })
    .eq('tenant_id', tenantId);
  expect(unpublished.error).toBeNull();

  try {
    await page.goto(`${residentialOrigin}/site`);
    await expect(page.getByRole('heading', { name: accounts.residential.name })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page).toHaveTitle(accounts.residential.name);
    await expect(page.getByRole('link', { name: 'Request a quote / Book' })).toHaveAttribute(
      'href',
      '/book',
    );
    await expect(page.getByText('This website is not published yet.')).toBeVisible();
  } finally {
    if (previous.data) {
      await admin
        .from('tenant_marketing_site_settings')
        .update({ is_published: previous.data.is_published })
        .eq('tenant_id', tenantId);
    }
  }
});
