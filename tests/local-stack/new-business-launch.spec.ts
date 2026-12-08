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

  await page.goto(`${origin}${programPath}/apply`);
  await page.getByLabel('Business legal name').fill('QA Launch Cleaning');
  await page.getByLabel('State of registration').selectOption('WY');
  await page.getByLabel('Formation or registration date').fill('2020-01-01');
  await page.getByLabel('Registration number').fill('QA-LAUNCH-OLD');
  await page.getByLabel('Owner name').fill('Quinn Applicant');
  await page.getByLabel('Email').fill('launch.old@example.test');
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
  await expect(page.getByText('registered within the last 12 months')).toBeVisible();

  const formed = new Date();
  formed.setUTCDate(formed.getUTCDate() - 30);
  await page.getByLabel('Formation or registration date').fill(formed.toISOString().slice(0, 10));
  await page.getByLabel('Registration number').fill('QA-LAUNCH-1');
  await page.getByLabel('Email').fill('launch.applicant@example.test');
  await page.getByLabel('Proof of registration').setInputFiles({
    name: 'notes.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not an image'),
  });
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('PDF, JPG, or PNG')).toBeVisible();

  await page.getByLabel('Proof of registration').setInputFiles({
    name: 'registration.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByRole('heading', { name: 'Application received' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

  await signIn(page, accounts.platformAdmin.email);
  await page.goto(`${adminOrigin}${programPath}`);
  await expect(page.getByRole('link', { name: 'QA Launch Cleaning' })).toBeVisible();
});
