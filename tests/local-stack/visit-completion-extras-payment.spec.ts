import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const tenantId = accounts.residential.tenantId;
const customerId = accounts.residential.customers.riley.id;
const propertyId = accounts.residential.properties.home.id;
const cleanerId = accounts.residential.cleaner.userId;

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

async function signIn(page: Page, email: string) {
  await page.goto(`${residentialOrigin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('a field employee can drop an extra service and record a non-preferred payment', async ({
  page,
}) => {
  const admin = localAdmin();
  const quoteId = randomUUID();
  const visitId = randomUUID();
  const baseLineId = randomUUID();
  const ovenLineId = randomUUID();
  const fridgeLineId = randomUUID();
  const starts = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const ends = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  let { data: stage } = await admin
    .from('tenant_quote_pipeline_stages')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('system_status', 'accepted')
    .maybeSingle();
  if (!stage?.id) {
    const seeded = await admin
      .from('tenant_quote_pipeline_stages')
      .insert({
        tenant_id: tenantId,
        name: 'Accepted',
        sort_order: 3,
        is_system: true,
        system_status: 'accepted',
      })
      .select('id')
      .single();
    expect(seeded.error).toBeNull();
    stage = seeded.data;
  }
  expect(stage?.id).toBeTruthy();

  const profileBefore = await admin
    .from('tenant_customer_profiles')
    .select('preferred_payment_method')
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId)
    .maybeSingle();
  const previousPreferred = profileBefore.data?.preferred_payment_method ?? null;

  await admin
    .from('tenant_customer_profiles')
    .update({ preferred_payment_method: 'card' })
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId);

  const quoteInsert = await admin.from('tenant_quotes').insert({
    id: quoteId,
    tenant_id: tenantId,
    customer_id: customerId,
    property_id: propertyId,
    title: 'Completion extras QA quote',
    status: 'accepted',
    amount_cents: 20000,
    pipeline_stage_id: stage!.id,
    is_locked: true,
    accepted_at: new Date().toISOString(),
  });
  expect(quoteInsert.error).toBeNull();

  const linesInsert = await admin.from('tenant_quote_line_items').insert([
    {
      id: baseLineId,
      quote_id: quoteId,
      tenant_id: tenantId,
      sort_order: 0,
      service_label: 'Standard clean',
      frequency: 'weekly',
      amount_cents: 12000,
    },
    {
      id: ovenLineId,
      quote_id: quoteId,
      tenant_id: tenantId,
      sort_order: 1,
      service_label: 'Inside oven',
      frequency: 'one_time',
      amount_cents: 4500,
    },
    {
      id: fridgeLineId,
      quote_id: quoteId,
      tenant_id: tenantId,
      sort_order: 2,
      service_label: 'Inside fridge',
      frequency: 'one_time',
      amount_cents: 3500,
    },
  ]);
  expect(linesInsert.error).toBeNull();

  const visitInsert = await admin.from('tenant_scheduled_visits').insert({
    id: visitId,
    tenant_id: tenantId,
    customer_id: customerId,
    property_id: propertyId,
    quote_id: quoteId,
    title: 'Completion extras QA visit',
    starts_at: starts,
    ends_at: ends,
    status: 'scheduled',
    visit_purpose: 'service',
    expected_amount_cents: 20000,
  });
  expect(visitInsert.error).toBeNull();

  const assigneeInsert = await admin.from('tenant_scheduled_visit_assignees').insert({
    visit_id: visitId,
    user_id: cleanerId,
  });
  expect(assigneeInsert.error).toBeNull();

  try {
    await page.context().grantPermissions(['geolocation'], { origin: residentialOrigin });
    await page.context().setGeolocation({ latitude: 35.6, longitude: -82.4 });
    await signIn(page, accounts.residential.cleaner.email);
    await page.goto(`${residentialOrigin}/schedule/${visitId}`);
    await expect(page.getByRole('button', { name: 'Check in', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Complete job' })).toBeVisible({
      timeout: 30_000,
    });

    await page.getByRole('button', { name: 'Complete job' }).click();
    await expect(page.getByText('Which extra services did you complete?')).toBeVisible();
    await expect(page.getByLabel(/Inside oven/)).toBeChecked();
    await expect(page.getByLabel(/Inside fridge/)).toBeChecked();
    await page.getByLabel(/Inside fridge/).uncheck();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByText('Did you collect payment from the customer?')).toBeVisible();
    await page.getByRole('button', { name: 'Yes' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('button', { name: 'Zelle' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cash' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Card' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'ACH / bank transfer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Other' })).toBeVisible();
    await page.getByRole('button', { name: 'Zelle' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByLabel('Amount (USD)')).toBeVisible();
    await page.getByLabel('Amount (USD)').fill('165.00');
    await page.getByLabel('Zelle confirmation (optional)').fill('ZL-QA-4411');
    await page.getByRole('button', { name: 'Mark complete' }).click();
    await expect(page.getByText('Payment: zelle · $165.00 · ZL-QA-4411')).toBeVisible({
      timeout: 30_000,
    });

    const { data: visit } = await admin
      .from('tenant_scheduled_visits')
      .select(
        'status, expected_amount_cents, completion_collected_method, completion_collected_amount_cents, completion_payment_reference, completion_applied_extras, completion_invoice_id',
      )
      .eq('id', visitId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    expect(visit?.status).toBe('completed');
    expect(visit?.expected_amount_cents).toBe(16500);
    expect(visit?.completion_collected_method).toBe('zelle');
    expect(visit?.completion_collected_amount_cents).toBe(16500);
    expect(visit?.completion_payment_reference).toBe('ZL-QA-4411');
    expect(visit?.completion_applied_extras).toEqual([
      { id: ovenLineId, label: 'Inside oven', amountCents: 4500 },
    ]);

    const { data: quote } = await admin
      .from('tenant_quotes')
      .select('amount_cents')
      .eq('id', quoteId)
      .maybeSingle();
    expect(quote?.amount_cents).toBe(20000);

    const { data: invoice } = await admin
      .from('tenant_invoices')
      .select('amount_cents, amount_paid_cents, line_items')
      .eq('id', visit!.completion_invoice_id!)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    expect(invoice?.amount_cents).toBe(16500);
    expect(invoice?.amount_paid_cents).toBe(16500);
    expect(invoice?.line_items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Standard clean', amountCents: 12000 }),
        expect.objectContaining({ label: 'Inside oven', amountCents: 4500 }),
      ]),
    );
    expect(JSON.stringify(invoice?.line_items)).not.toContain('Inside fridge');

    const { data: payment } = await admin
      .from('tenant_invoice_payments')
      .select('method, amount_cents, zelle_confirmation, notes')
      .eq('invoice_id', visit!.completion_invoice_id!)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    expect(payment?.method).toBe('zelle');
    expect(payment?.amount_cents).toBe(16500);
    expect(payment?.zelle_confirmation).toBe('ZL-QA-4411');
  } finally {
    const { data: completed } = await admin
      .from('tenant_scheduled_visits')
      .select('completion_invoice_id')
      .eq('id', visitId)
      .maybeSingle();
    if (completed?.completion_invoice_id) {
      await admin
        .from('tenant_invoice_payments')
        .delete()
        .eq('invoice_id', completed.completion_invoice_id);
      await admin.from('tenant_invoices').delete().eq('id', completed.completion_invoice_id);
    }
    await admin.from('tenant_scheduled_visit_assignees').delete().eq('visit_id', visitId);
    await admin.from('tenant_scheduled_visits').delete().eq('id', visitId);
    await admin.from('tenant_quote_line_items').delete().eq('quote_id', quoteId);
    await admin.from('tenant_quotes').delete().eq('id', quoteId);
    if (previousPreferred) {
      await admin
        .from('tenant_customer_profiles')
        .update({ preferred_payment_method: previousPreferred })
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId);
    }
  }
});
