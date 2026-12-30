import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const origin = `http://${accounts.residential.slug}.lvh.me:3000`;

function visibleFile(page: Page, id: string) {
  return page.locator('#main').locator(`#${id}`).filter({ visible: true });
}

async function signIn(page: Page, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('owner imports an open quote and an unpaid invoice without duplicates', async ({ page }) => {
  const stamp = Date.now().toString().slice(-6);
  const first = `Nia${stamp}`;
  const last = `Bill${stamp}`;
  const email = `nia.bill.${stamp}@example.test`;
  await signIn(page, accounts.residential.owner.email);

  await page.goto(`${origin}/customers/import`);
  await page
    .locator('#main')
    .locator('#customer-import-file')
    .filter({ visible: true })
    .setInputFiles({
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          'First Name,Last Name,Email,Phone,Address,City,State,Zip',
          `${first},${last},${email},(239) 555-0199,88 Import Lane,Asheville,NC,28801`,
        ].join('\n'),
      ),
    });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await page.locator('#main').getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Created 1\./)).toBeVisible();

  const quoteCsv = [
    'Quote number,Customer name,Customer email,Status,Total,Title',
    `Q-${stamp},${first} ${last},${email},sent,180.00,Imported quote ${stamp}`,
  ].join('\n');
  await page.goto(`${origin}/quotes`);
  await expect(page.getByRole('link', { name: 'Import quotes' })).toBeVisible();
  await page.goto(`${origin}/quotes/import`);
  await visibleFile(page, 'quote-import-file').setInputFiles({
    name: 'quotes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(quoteCsv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByText(`Q-${stamp}`)).toBeVisible();
  const quoteCheck = page.locator('#main').getByRole('checkbox', { name: `Import Q-${stamp}` });
  if (!(await quoteCheck.isChecked())) await quoteCheck.check();
  await page.locator('#main').getByRole('button', { name: 'Refresh preview' }).click();
  await expect(page.locator('#main').getByRole('button', { name: 'Confirm import' })).toBeEnabled();
  await page.locator('#main').getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Imported 1 quote/)).toBeVisible({ timeout: 30_000 });

  await page.goto(`${origin}/quotes/import`);
  await visibleFile(page, 'quote-import-file').setInputFiles({
    name: 'quotes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(quoteCsv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByText(/already in this workspace/)).toBeVisible();

  const invoiceCsv = [
    'Invoice number,Customer name,Customer email,Status,Total,Remaining balance,Due date,Title',
    `00${stamp},${first} ${last},${email},open,200.00,75.00,2026-12-31,Imported invoice ${stamp}`,
  ].join('\n');
  await page.goto(`${origin}/billing/invoices/import`);
  await visibleFile(page, 'invoice-import-file').setInputFiles({
    name: 'invoices.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(invoiceCsv),
  });
  await page.locator('#main').getByRole('button', { name: 'Preview import' }).click();
  await expect(page.locator('#main').getByText(`00${stamp}`)).toBeVisible();
  await page.locator('#main').getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/Imported 1 invoice/)).toBeVisible();

  await page.goto(`${origin}/billing/invoices?q=00${stamp}`);
  await expect(
    page
      .locator('#main')
      .getByRole('link')
      .filter({ hasText: `Invoice #00${stamp}` }),
  ).toHaveCount(1);
});

test('a field employee cannot open quote or invoice import', async ({ page }) => {
  await signIn(page, accounts.residential.cleaner.email);
  await page.goto(`${origin}/quotes/import`);
  await expect(page.getByRole('heading', { name: 'Import quotes' })).toHaveCount(0);
  await page.goto(`${origin}/billing/invoices/import`);
  await expect(page.getByRole('heading', { name: 'Import invoices' })).toHaveCount(0);
});
