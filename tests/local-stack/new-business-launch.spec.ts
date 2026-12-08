import { expect, test, type Page } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const origin = 'http://lvh.me:3000';
const adminOrigin = 'http://admin.lvh.me:3000';
const programPath = '/programs/new-business-launch';

async function signIn(page: Page, email: string) {
  await page.goto(`${adminOrigin}/sign-in`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(accounts.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

test('public launch program page is indexable', async ({ page }) => {
  await page.goto(`${origin}${programPath}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'New Business Launch Program' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Eligibility' })).toBeVisible();
  await expect(page.getByText('It is not a random drawing')).toBeVisible();

  const title = await page.title();
  expect(title).toContain('New Business Launch Program');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /merit rubric/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${origin}${programPath}`,
  );
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    /New Business Launch Program/,
  );
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', /.+/);
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
    'content',
    'summary_large_image',
  );
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

  const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
  const parsed = JSON.parse(jsonLd ?? '{}') as { '@graph'?: { '@type': string }[] };
  const types = (parsed['@graph'] ?? []).map((node) => node['@type']);
  expect(types).toContain('Organization');
  expect(types).toContain('FAQPage');

  const sitemap = await page.request.get(`${origin}/sitemap.xml`);
  expect(sitemap.ok()).toBe(true);
  expect(await sitemap.text()).toContain(`${origin}${programPath}`);

  const robots = await page.request.get(`${origin}/robots.txt`);
  expect(robots.ok()).toBe(true);
  const robotsText = await robots.text();
  expect(robotsText).toContain('/programs/');
  expect(robotsText).not.toContain('Disallow: /programs');
});

test('apply form rejects an ineligible date and accepts a new business', async ({ page }) => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const formed = new Date();
  formed.setUTCDate(formed.getUTCDate() - 30);
  const formedOn = formed.toISOString().slice(0, 10);

  async function fillApplication(input: {
    formedOn: string;
    registration: string;
    email: string;
    fileName: string;
    file: Buffer;
  }) {
    await page.getByLabel('Business legal name').fill('QA Launch Cleaning');
    await page.getByLabel('State of registration').selectOption('WY');
    await page.getByLabel('Formation or registration date').fill(input.formedOn);
    await page.getByLabel('Registration number').fill(input.registration);
    await page.getByLabel('Owner name').fill('Quinn Applicant');
    await page.getByLabel('Email').fill(input.email);
    await page.getByLabel('Phone').fill('3075550199');
    await page.getByLabel('City').fill('Casper');
    await page.getByLabel('Services').fill('House cleaning');
    await page
      .getByLabel('Plans and community impact')
      .fill('We plan to hire locally and clean homes for families who are new to Casper.');
    await page.getByLabel('Proof of registration').setInputFiles({
      name: input.fileName,
      mimeType: 'image/png',
      buffer: input.file,
    });
  }

  await page.goto(`${origin}${programPath}/apply`);
  await fillApplication({
    formedOn: '2020-01-01',
    registration: 'QA-LAUNCH-OLD',
    email: 'launch.old@example.test',
    fileName: 'registration.png',
    file: png,
  });
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('registered within the last 12 months')).toBeVisible();

  await fillApplication({
    formedOn,
    registration: 'QA-LAUNCH-1',
    email: 'launch.applicant@example.test',
    fileName: 'notes.png',
    file: Buffer.from('not an image'),
  });
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('That proof file was not accepted')).toBeVisible();

  await fillApplication({
    formedOn,
    registration: 'QA-LAUNCH-1',
    email: 'launch.applicant@example.test',
    fileName: 'registration.png',
    file: png,
  });
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByRole('heading', { name: 'Application received' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

  await signIn(page, accounts.platformAdmin.email);
  await page.goto(`${adminOrigin}${programPath}`);
  await expect(page.getByRole('link', { name: 'QA Launch Cleaning' })).toBeVisible();
});

test('platform admin reviews proof, one winner, a Starter award, and the impact CSV', async ({
  page,
}) => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const formed = new Date();
  formed.setUTCDate(formed.getUTCDate() - 30);
  const formedOn = formed.toISOString().slice(0, 10);
  const winnerName = '=QA Formula Cleaning';

  async function submitApplication(input: { name: string; registration: string; email: string }) {
    await page.goto(`${origin}${programPath}/apply`);
    await page.getByLabel('Business legal name').fill(input.name);
    await page.getByLabel('State of registration').selectOption('WY');
    await page.getByLabel('Formation or registration date').fill(formedOn);
    await page.getByLabel('Registration number').fill(input.registration);
    await page.getByLabel('Owner name').fill('Quinn Applicant');
    await page.getByLabel('Email').fill(input.email);
    await page.getByLabel('Phone').fill('3075550199');
    await page.getByLabel('City').fill('Casper');
    await page.getByLabel('Services').fill('House cleaning');
    await page
      .getByLabel('Plans and community impact')
      .fill('We plan to hire locally and clean homes for families who are new to Casper.');
    await page.getByLabel('Proof of registration').setInputFiles({
      name: 'registration.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await page.getByRole('button', { name: 'Submit application' }).click();
    await expect(page.getByRole('heading', { name: 'Application received' })).toBeVisible({
      timeout: 20_000,
    });
  }

  await submitApplication({
    name: winnerName,
    registration: 'QA-FORMULA-1',
    email: 'launch.formula@example.test',
  });
  await submitApplication({
    name: 'QA Second Launch',
    registration: 'QA-SECOND-1',
    email: 'launch.second@example.test',
  });

  await signIn(page, accounts.platformAdmin.email);
  await page.goto(`${adminOrigin}${programPath}`);
  await expect(page.getByRole('link', { name: winnerName })).toBeVisible();
  await expect(page.getByRole('link', { name: 'QA Second Launch' })).toBeVisible();

  await page.getByRole('link', { name: winnerName }).click();
  const proofHref = await page.getByRole('link', { name: 'View proof' }).getAttribute('href');
  expect(proofHref).toBeTruthy();
  const proof = await page.request.get(new URL(proofHref!, adminOrigin).toString());
  expect(proof.status()).toBe(200);
  expect(proof.headers()['content-type'] ?? '').toContain('image/png');
  expect(
    Buffer.from(await proof.body())
      .subarray(0, 8)
      .equals(png.subarray(0, 8)),
  ).toBe(true);

  await page.getByLabel('Need (1–5)').fill('5');
  await page.getByLabel('Plan quality (1–5)').fill('4');
  await page.getByLabel('Local impact (1–5)').fill('5');
  await page.getByLabel('Notes').fill('Strong local plan.');
  await page.getByRole('button', { name: 'Save score' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await page.getByLabel('Status').selectOption('winner');
  await page.getByRole('button', { name: 'Save status' }).click();
  await expect(page.getByText(/· Winner/)).toBeVisible();

  await page.goto(`${adminOrigin}${programPath}`);
  await page.getByRole('link', { name: 'QA Second Launch' }).click();
  await page.getByLabel('Need (1–5)').fill('3');
  await page.getByLabel('Plan quality (1–5)').fill('3');
  await page.getByLabel('Local impact (1–5)').fill('3');
  await page.getByRole('button', { name: 'Save score' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.getByLabel('Status').selectOption('winner');
  await page.getByRole('button', { name: 'Save status' }).click();
  await expect(page.getByText('This month already has a winner.')).toBeVisible();

  await page.goto(`${adminOrigin}${programPath}`);
  await page.getByRole('link', { name: winnerName }).click();
  await page.getByLabel('Workspace address').fill(accounts.commercial.slug);
  await page.getByRole('button', { name: 'Apply award' }).click();
  await expect(page.getByText(/Promotion code NBLP/)).toBeVisible();
  await expect(page.getByText(/Promotion code NBLP/)).toHaveCount(1);

  await page.goto(`${adminOrigin}${programPath}/impact`);
  await expect(page.getByRole('heading', { name: 'Launch program impact' })).toBeVisible();
  const csvResponse = await page.request.get(`${adminOrigin}${programPath}/impact/export`);
  expect(csvResponse.status()).toBe(200);
  const csv = await csvResponse.text();
  expect(csv.split(/\r?\n/)[0]).toBe(
    'Cycle,Applicants,Winner business,Winner email,Award start,Award end,Active at 6 months,Subscribed at 6 months,Jobs added at 6 months,Customers served at 6 months,Active at 12 months,Subscribed at 12 months,Jobs added at 12 months,Customers served at 12 months',
  );
  expect(csv).toContain("'=QA Formula Cleaning");
  expect(csv).not.toMatch(/(^|\n)=QA Formula Cleaning/);
  expect(csv.split("'=QA Formula Cleaning").length - 1).toBe(1);
});
