import { expect, test } from '@playwright/test';
import accounts from '../../scripts/local-stack/qa-accounts.json';
import { signInPlatformStaff } from './platformStaffMfa';

const adminOrigin = 'http://admin.lvh.me:3000';

test('platform admin password sign-in stops at MFA enrollment', async ({ page }) => {
  await page.goto(`${adminOrigin}/sign-in`);
  await page.getByLabel('Email').fill(accounts.platformAdmin.email);
  await page.getByLabel('Password').fill(accounts.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?mfa=required|\/sign-in\/mfa/, { timeout: 30_000 });
  await page.goto(`${adminOrigin}/tenants`);
  await expect(page.getByRole('heading', { name: 'Tenants', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\?mfa=required|\/sign-in\/mfa/);
});

test('platform admin enrolls TOTP, opens tenants, and sales stays on pipeline', async ({
  page,
}) => {
  await signInPlatformStaff(page, adminOrigin, accounts.platformAdmin.email);
  await page.goto(`${adminOrigin}/tenants`);
  await expect(page.getByRole('heading', { name: 'Tenants', exact: true })).toBeVisible();

  await page.goto(`${adminOrigin}/settings`);
  await expect(page.getByRole('heading', { name: 'Invite sales' })).toBeVisible();
  await page.getByLabel('Name').fill('Casey Closer');
  await page.getByLabel('Email').fill('not-an-email');
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText(/valid email/i)).toBeVisible();
  await expect(page.getByLabel('Name')).toHaveValue('Casey Closer');
  await expect(page.getByLabel('Email')).toHaveValue('not-an-email');

  await page.getByLabel('Email').fill(accounts.residential.owner.email);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText(/already has an account/i)).toBeVisible();
  await expect(page.getByLabel('Name')).toHaveValue('Casey Closer');
  await expect(page.getByLabel('Email')).toHaveValue(accounts.residential.owner.email);

  const invitedEmail = `sales.invite.${Date.now()}@example.test`;
  await page.getByLabel('Name').fill('Riley Invite');
  await page.getByLabel('Email').fill(invitedEmail);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText(new RegExp(`Invite created for ${invitedEmail}`))).toBeVisible();
  const inviteUrl = await page.locator('#sales-invite-url').inputValue();
  expect(inviteUrl).toContain('/complete-sales-invite#token=');
  expect(inviteUrl).not.toContain('?token=');
  await expect(page.getByRole('listitem').filter({ hasText: invitedEmail })).toBeVisible();
});

test('sales closer enrolls TOTP and cannot open tenants', async ({ page }) => {
  await signInPlatformStaff(page, adminOrigin, accounts.platformSales.email);
  await page.goto(`${adminOrigin}/`);
  await expect(page.getByRole('heading', { name: /sales dashboard/i })).toBeVisible({
    timeout: 30_000,
  });
  await page.goto(`${adminOrigin}/tenants`);
  await expect(page).toHaveURL(/access-denied|\/$/);
});
