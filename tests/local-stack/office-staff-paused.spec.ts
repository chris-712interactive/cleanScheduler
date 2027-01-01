import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const trialOrigin = `http://${accounts.trial.slug}.lvh.me:3000`;
const trialTenantId = accounts.trial.tenantId;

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

test('office staff on a trial-expired workspace stays on the paused billing screen', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const admin = localAdmin();
  const stamp = Date.now();
  const email = `office.paused.${stamp}@example.test`;

  const { data: billingBefore, error: billingReadError } = await admin
    .from('tenant_billing_accounts')
    .select('status, trial_ends_at')
    .eq('tenant_id', trialTenantId)
    .maybeSingle();
  if (billingReadError || !billingBefore) {
    throw new Error(billingReadError?.message ?? 'Missing trial billing row.');
  }

  const { data: officeRole, error: roleError } = await admin
    .from('tenant_roles')
    .select('id')
    .eq('tenant_id', trialTenantId)
    .eq('slug', 'office-staff')
    .maybeSingle();
  if (roleError || !officeRole?.id) {
    throw new Error(roleError?.message ?? 'Office staff role is missing on the trial workspace.');
  }

  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      app_role: 'employee',
      tenant_role: 'viewer',
      current_tenant_id: trialTenantId,
    },
    user_metadata: {},
  });
  const userId = created.data.user?.id;
  if (created.error || !userId) {
    throw new Error(created.error?.message ?? 'Could not create office staff user.');
  }

  await admin.from('user_profiles').upsert(
    {
      user_id: userId,
      app_role: 'employee',
      display_name: 'Office Pause',
      first_name: 'Office',
      last_name: 'Pause',
    },
    { onConflict: 'user_id' },
  );
  const { error: membershipError } = await admin.from('tenant_memberships').upsert(
    {
      tenant_id: trialTenantId,
      user_id: userId,
      role: 'viewer',
      role_id: officeRole.id,
      is_active: true,
    },
    { onConflict: 'tenant_id,user_id' },
  );
  if (membershipError) throw new Error(membershipError.message);

  const { error: expireError } = await admin
    .from('tenant_billing_accounts')
    .update({
      status: 'trialing',
      trial_ends_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .eq('tenant_id', trialTenantId);
  if (expireError) throw new Error(expireError.message);

  try {
    await signIn(page, trialOrigin, email);
    await page.goto(`${trialOrigin}/schedule`);
    await expect(page).toHaveURL(/\/billing/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible();
    const pausedCopy = page
      .locator('#main')
      .getByText('This workspace is paused. Ask an owner or admin to renew the plan.')
      .filter({ visible: true });
    await expect(pausedCopy).toBeVisible();
    await expect(page.getByRole('button', { name: 'Subscribe now' })).toHaveCount(0);

    await page.goto(`${trialOrigin}/billing/invoices`);
    await expect(page).toHaveURL(/\/billing\/?(\?|$)/, { timeout: 20_000 });
    await expect(
      page
        .locator('#main')
        .getByText('This workspace is paused. Ask an owner or admin to renew the plan.')
        .filter({ visible: true }),
    ).toBeVisible();
  } finally {
    await admin
      .from('tenant_billing_accounts')
      .update({
        status: billingBefore.status,
        trial_ends_at: billingBefore.trial_ends_at,
      })
      .eq('tenant_id', trialTenantId);
  }
});
