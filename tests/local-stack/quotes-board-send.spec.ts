import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const quotesBoardUrl = new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`);
const quoteDetailUrl = /\/quotes\/[0-9a-f-]{36}/;

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

async function continueWizard(page: Page) {
  await page.getByRole('button', { name: 'Continue' }).click();
}

/** Quote forms render one field. Streaming can leave a hidden copy with the same id. */
function visibleMainField(page: Page, selector: string) {
  return page.locator('#main').locator(selector).filter({ visible: true });
}

function customerName(stamp: string) {
  return new RegExp(`Quote${stamp}`);
}

function consultationBlocked(page: Page) {
  return page
    .locator('#main')
    .getByText('This customer needs a completed consultation before you can send a quote.');
}

async function fillNewQuoteWizard(page: Page, title: string, stamp: string) {
  await page.goto(`${residentialOrigin}/quotes/new`);
  await expect(page.getByRole('heading', { name: 'New quote' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('radio', { name: 'New customer' }).first().check();
  await visibleMainField(page, '#quote_title').fill(title);
  await visibleMainField(page, '#inline_customer_first_name').fill(`Quote${stamp}`);
  await visibleMainField(page, '#inline_customer_last_name').fill('Board');
  await visibleMainField(page, '#inline_customer_email').fill(`quote.${stamp}@example.test`);
  await visibleMainField(page, '#new_inline_property_address_line1').fill('18 Board Street');
  await visibleMainField(page, '#new_inline_property_city').fill('Asheville');
  await visibleMainField(page, '#new_inline_property_state').fill('NC');
  await visibleMainField(page, '#new_inline_property_postal_code').fill('28801');
  await continueWizard(page);
  await continueWizard(page);
  await continueWizard(page);
  await visibleMainField(page, '[aria-label="Job type"]').selectOption({ index: 1 });
  await visibleMainField(page, 'input[name="line_amount"]').fill('120.00');
  await continueWizard(page);
  await expect(page.getByRole('button', { name: 'Save as draft' })).toBeVisible();
}

async function openQuoteFromBoard(page: Page, stamp: string) {
  await page.getByRole('link', { name: customerName(stamp) }).click();
  await expect(page).toHaveURL(quoteDetailUrl, { timeout: 30_000 });
}

function localAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

async function setConsultationRequired(required: boolean) {
  const admin = localAdmin();
  const { error } = await admin
    .from('tenant_operational_settings')
    .update({ require_consultation_before_quote: required })
    .eq('tenant_id', accounts.residential.tenantId);
  if (error) throw new Error(error.message);
}

test('saving or sending a quote returns to the quotes board', async ({ page }) => {
  const stamp = Date.now().toString().slice(-7);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);

  await fillNewQuoteWizard(page, `Draft board ${stamp}`, `${stamp}d`);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Quotes' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: customerName(`${stamp}d`) })).toBeVisible();

  await fillNewQuoteWizard(page, `Sent board ${stamp}`, `${stamp}s`);
  await expect(
    page.getByText('This workspace requires a completed consultation before a quote can be sent.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Send to customer' }).click();
  await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });
  await expect(
    page.getByText(
      'This customer needs a completed consultation before the quote can be sent. The quote was saved as a draft so you can send it after the consultation.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: customerName(`${stamp}s`) })).toBeVisible();

  await openQuoteFromBoard(page, `${stamp}s`);
  await setConsultationRequired(false);
  try {
    await page.getByRole('button', { name: 'Send to customer', exact: true }).click();
    await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });
    await expect(page.getByRole('link', { name: customerName(`${stamp}s`) })).toBeVisible();
  } finally {
    await setConsultationRequired(true);
  }
});

test('quote edit validation stays on the form and a successful save returns to the board', async ({
  page,
}) => {
  const stamp = Date.now().toString().slice(-7);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await fillNewQuoteWizard(page, `Edit board ${stamp}`, `${stamp}e`);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });

  await openQuoteFromBoard(page, `${stamp}e`);
  await expect(page.getByRole('heading', { name: `Edit board ${stamp}` })).toBeVisible({
    timeout: 30_000,
  });
  await visibleMainField(page, '#edit_quote_title').fill('');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(quoteDetailUrl);
  await expect(visibleMainField(page, '#edit_quote_title')).toBeVisible();

  await visibleMainField(page, '#edit_quote_title').fill(`Edit board saved ${stamp}`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });
  await expect(page.getByRole('link', { name: customerName(`${stamp}e`) })).toBeVisible();
});

test('draft quotes can be sent and pending quotes can be resent', async ({ page }) => {
  const stamp = Date.now().toString().slice(-7);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await fillNewQuoteWizard(page, `Send draft ${stamp}`, `${stamp}p`);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });
  await expect(page.getByRole('link', { name: customerName(`${stamp}p`) })).toBeVisible({
    timeout: 30_000,
  });

  await openQuoteFromBoard(page, `${stamp}p`);
  await expect(page.getByRole('button', { name: 'Send to customer', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resend quote', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Send to customer', exact: true }).click();
  await expect(consultationBlocked(page)).toBeVisible();
  await expect(page).toHaveURL(quoteDetailUrl);

  await setConsultationRequired(false);
  try {
    await page.getByRole('button', { name: 'Send to customer', exact: true }).click();
    await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });

    await openQuoteFromBoard(page, `${stamp}p`);
    await expect(page.getByText(/Sent · \$120\.00 · Version 1/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send to customer', exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByText(/Version\s+1/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Resend quote', exact: true }).click();
    await expect(page.getByText('Quote resent to the customer.').first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page).toHaveURL(quotesBoardUrl, { timeout: 30_000 });
    await openQuoteFromBoard(page, `${stamp}p`);
    await expect(page.getByText(/Version\s+1/).first()).toBeVisible();
  } finally {
    await setConsultationRequired(true);
  }
});

test('a field cleaner cannot open quote send actions', async ({ page }) => {
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/quotes`);
  await expect(page).not.toHaveURL(/\/quotes$/);
  await expect(page.getByRole('button', { name: 'Send to customer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resend quote' })).toHaveCount(0);
});
