import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const apexOrigin = 'http://lvh.me:3000';
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const proOrigin = `http://${accounts.pro.slug}.lvh.me:3000`;
const proTenantId = accounts.pro.tenantId;

function localAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  if (!url || !key) throw new Error('Local stack Supabase URL and service role are required.');
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('This test only writes the disposable local database.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

async function signOut(page: Page, origin: string) {
  await page.goto(`${origin}/settings/account`);
  const signOutButton = page.getByRole('button', { name: /sign out/i });
  if (await signOutButton.count()) {
    await signOutButton.click();
  }
}

/** Invite form renders one field. Streaming can leave a hidden copy with the same label. */
function visibleInviteField(page: Page, label: string) {
  return page.locator('#main').getByLabel(label).filter({ visible: true });
}

function visibleInviteButton(page: Page, name: string | RegExp) {
  return page.locator('#main').getByRole('button', { name }).filter({ visible: true });
}

test('office invites, custom roles, and viewer write lock', async ({ page }) => {
  test.setTimeout(180_000);
  const admin = localAdmin();
  const stamp = Date.now();
  const viewerEmail = `viewer.rbac.${stamp}@example.test`;
  const customEmail = `custom.rbac.${stamp}@example.test`;

  // qa-residential already uses both Business office seats (owner + admin).
  // Pro has spare office seats, so Viewer and custom-role invites can land.
  const { data: customRole, error: roleError } = await admin
    .from('tenant_roles')
    .insert({
      tenant_id: proTenantId,
      name: `Office lead ${stamp}`,
      slug: `office-lead-${stamp}`,
      description: 'Quotes only',
      base_role: 'viewer',
      is_system: false,
    })
    .select('id')
    .single();
  if (roleError || !customRole)
    throw new Error(roleError?.message ?? 'Could not create custom role.');
  await admin.from('tenant_role_permissions').insert([
    { role_id: customRole.id, permission_key: 'quotes.view' },
    { role_id: customRole.id, permission_key: 'quotes.manage' },
    { role_id: customRole.id, permission_key: 'customers.view' },
  ]);

  await signIn(page, proOrigin, accounts.pro.owner.email);
  await page.goto(`${proOrigin}/employees/new`);
  await visibleInviteField(page, 'Work email').fill(viewerEmail);
  await visibleInviteField(page, 'Permission level').selectOption({
    label: 'Viewer — read-only access',
  });
  await visibleInviteButton(page, 'Email invite').click();
  await expect(visibleInviteButton(page, /Copy invite link/i)).toBeVisible({
    timeout: 20_000,
  });

  await page.goto(`${proOrigin}/employees`);
  await expect(page.locator('#main').getByRole('cell', { name: viewerEmail })).toBeVisible();
  await expect(
    page
      .locator('#main')
      .getByRole('button', { name: /Copy invite link/i })
      .first(),
  ).toBeVisible();

  const { data: pending } = await admin
    .from('employee_invites')
    .select('token, invited_role, used_at')
    .eq('tenant_id', proTenantId)
    .eq('email_normalized', viewerEmail)
    .is('used_at', null)
    .maybeSingle();
  expect(pending?.token).toBeTruthy();
  expect(pending?.invited_role).toBe('viewer');

  await page.goto(`${apexOrigin}/complete-employee-invite?token=${pending!.token}`);
  await expect(page.getByRole('heading', { name: /Join / })).toBeVisible();
  await page.locator('#emp-password').fill(password);
  await page.locator('#emp-confirm').fill(password);
  await page.getByRole('button', { name: 'Create account & open workspace' }).click();
  await expect(page).toHaveURL(new RegExp(`${accounts.pro.slug}\\.lvh\\.me`), {
    timeout: 30_000,
  });

  await signOut(page, proOrigin);
  await signIn(page, proOrigin, viewerEmail);
  await page.goto(`${proOrigin}/customers`);
  await expect(page.getByRole('link', { name: 'Add customer' })).toHaveCount(0);
  await page.goto(`${proOrigin}/quotes`);
  await expect(page.getByRole('link', { name: 'Add quote' })).toHaveCount(0);

  await signOut(page, proOrigin);
  await signIn(page, proOrigin, accounts.pro.owner.email);
  await page.goto(`${proOrigin}/employees/new`);
  await visibleInviteField(page, 'Work email').fill(customEmail);
  await visibleInviteField(page, 'Permission level').selectOption({
    label: `Office lead ${stamp} (custom)`,
  });
  await visibleInviteButton(page, 'Email invite').click();
  await expect(visibleInviteButton(page, /Copy invite link/i)).toBeVisible({
    timeout: 20_000,
  });
  const { data: customInvite } = await admin
    .from('employee_invites')
    .select('token, role_id')
    .eq('tenant_id', proTenantId)
    .eq('email_normalized', customEmail)
    .maybeSingle();
  expect(customInvite?.role_id).toBe(customRole.id);

  await signOut(page, proOrigin);
  await signIn(page, residentialOrigin, accounts.residential.admin.email);
  await page.goto(`${residentialOrigin}/settings/roles`);
  const ownerCard = page
    .locator('#main article')
    .filter({ has: page.getByRole('heading', { name: /OwnerBuilt-in/ }) })
    .first();
  await expect(ownerCard.getByRole('button', { name: 'Edit' })).toHaveCount(0);

  await page.goto(`${residentialOrigin}/employees/${accounts.residential.owner.userId}`);
  await expect(page).toHaveURL(/\/employees/);
});
