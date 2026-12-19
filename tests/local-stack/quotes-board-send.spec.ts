import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;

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

async function fillNewQuoteWizard(page: Page, title: string, stamp: string) {
  await page.goto(`${residentialOrigin}/quotes/new`);
  await expect(page.getByRole('heading', { name: 'New quote' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('New customer').check();
  await page.locator('#quote_title').fill(title);
  await page.locator('#inline_customer_first_name').fill(`Quote${stamp}`);
  await page.locator('#inline_customer_last_name').fill('Board');
  await page.locator('#inline_customer_email').fill(`quote.${stamp}@example.test`);
  await page.locator('#new_inline_property_address_line1').fill('18 Board Street');
  await page.locator('#new_inline_property_city').fill('Asheville');
  await page.locator('#new_inline_property_state').fill('NC');
  await page.locator('#new_inline_property_postal_code').fill('28801');
  await continueWizard(page);
  await continueWizard(page);
  await continueWizard(page);
  await page.getByLabel('Job type').selectOption({ index: 1 });
  await page.locator('input[name="line_amount"]').fill('120.00');
  await continueWizard(page);
  await expect(page.getByRole('button', { name: 'Save as draft' })).toBeVisible();
}

test('saving or sending a quote returns to the quotes board', async ({ page }) => {
  const stamp = Date.now().toString().slice(-7);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);

  await fillNewQuoteWizard(page, `Draft board ${stamp}`, `${stamp}d`);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page).toHaveURL(new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`), {
    timeout: 30_000,
  });
  await expect(page.getByRole('heading', { name: 'Quotes' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: `Quote${stamp}d Board` })).toBeVisible();
  await expect(page.getByText(`Draft board ${stamp}`)).toBeVisible();

  await fillNewQuoteWizard(page, `Sent board ${stamp}`, `${stamp}s`);
  await page.getByRole('button', { name: 'Send to customer' }).click();
  await expect(page).toHaveURL(new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`), {
    timeout: 30_000,
  });
  await expect(page.getByRole('link', { name: `Quote${stamp}s Board` })).toBeVisible();
  await expect(page.getByText(`Sent board ${stamp}`)).toBeVisible();
});

test('quote edit validation stays on the form and a successful save returns to the board', async ({
  page,
}) => {
  const stamp = Date.now().toString().slice(-7);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await fillNewQuoteWizard(page, `Edit board ${stamp}`, `${stamp}e`);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page).toHaveURL(new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`), {
    timeout: 30_000,
  });

  await page.getByRole('link', { name: `Quote${stamp}e Board` }).click();
  await expect(page.getByRole('heading', { name: `Edit board ${stamp}` })).toBeVisible({
    timeout: 30_000,
  });
  await page.locator('#edit_quote_title').fill('');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(/\/quotes\/[0-9a-f-]{36}/);
  await expect(page.locator('#edit_quote_title')).toBeVisible();

  await page.locator('#edit_quote_title').fill(`Edit board saved ${stamp}`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`), {
    timeout: 30_000,
  });
  await expect(page.getByText(`Edit board saved ${stamp}`)).toBeVisible();
});

test('draft quotes can be sent and pending quotes can be resent', async ({ page }) => {
  const stamp = Date.now().toString().slice(-7);
  await signIn(page, residentialOrigin, accounts.residential.owner.email);
  await fillNewQuoteWizard(page, `Send draft ${stamp}`, `${stamp}p`);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByRole('link', { name: `Quote${stamp}p Board` })).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole('link', { name: `Quote${stamp}p Board` }).click();
  await expect(page.getByRole('button', { name: 'Send to customer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resend quote' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Send to customer' }).click();
  await expect(page).toHaveURL(new RegExp(`${residentialOrigin}/quotes/?(\\?.*)?$`), {
    timeout: 30_000,
  });

  await page.getByRole('link', { name: `Quote${stamp}p Board` }).click();
  await expect(page.getByText(/Sent/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send to customer' })).toHaveCount(0);
  const versionBefore = await page
    .getByText(/Version\s+1/)
    .first()
    .textContent();
  expect(versionBefore).toMatch(/1/);
  await page.getByRole('button', { name: 'Resend quote' }).click();
  await expect(page.getByText('Quote resent to the customer.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Version\s+1/).first()).toBeVisible();
});

test('a field cleaner cannot open quote send actions', async ({ page }) => {
  await signIn(page, residentialOrigin, accounts.residential.cleaner.email);
  await page.goto(`${residentialOrigin}/quotes`);
  await expect(page).not.toHaveURL(/\/quotes$/);
  await expect(page.getByRole('button', { name: 'Send to customer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resend quote' })).toHaveCount(0);
});
