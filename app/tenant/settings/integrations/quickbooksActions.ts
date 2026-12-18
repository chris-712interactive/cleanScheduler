'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { featureGateErrorMessage } from '@/lib/billing/tenantFeatureGate';
import { assertFeatureEnabled } from '@/lib/billing/entitlements';
import { loadQuickBooksSyncAccess, QUICKBOOKS_PAUSED_MESSAGE } from '@/lib/quickbooks/access';
import {
  QUICKBOOKS_AUTHORIZE_URL,
  QUICKBOOKS_REVOKE_URL,
  readQuickBooksEnv,
} from '@/lib/quickbooks/config';
import { quickBooksCryptoConfigError } from '@/lib/quickbooks/crypto';
import {
  createQuickBooksOAuthState,
  hashQuickBooksOAuthState,
  QUICKBOOKS_STATE_TTL_MS,
} from '@/lib/quickbooks/oauth';
import { canConnectQuickBooks, canReviewQuickBooksSync } from '@/lib/quickbooks/roles';
import {
  isQuickBooksSchemaMissing,
  freshAccessToken,
  syncQuickBooksTenant,
} from '@/lib/quickbooks/runner';
import { listQuickBooksServiceItems } from '@/lib/quickbooks/items';
import { listQuickBooksTaxCodes, parseQuickBooksTaxCodes } from '@/lib/quickbooks/taxCodes';
import { decryptQuickBooksToken } from '@/lib/quickbooks/crypto';
import { revokeQuickBooksToken } from '@/lib/quickbooks/oauth';
import { retryQuickBooksLink } from '@/lib/quickbooks/policy';
import { OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import { isQuickBooksOutboundAllowed } from '@/lib/quickbooks/outbound';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { createAdminClient } from '@/lib/supabase/server';

export interface QuickBooksActionState {
  error?: string;
  success?: string;
}

function revalidateQuickBooks() {
  revalidatePath('/tenant/settings/integrations', 'page');
  revalidatePath('/tenant/settings/integrations/quickbooks', 'page');
}

async function ownerContext(slug: string, path: string) {
  const membership = await requireTenantPortalAccess(slug, path);
  const auth = await getAuthContext();
  return { membership, auth };
}

async function quickBooksBlockedMessage(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
): Promise<string | null> {
  const access = await loadQuickBooksSyncAccess(admin, tenantId);
  if (access.allowed) return null;
  if (access.paused) return QUICKBOOKS_PAUSED_MESSAGE;
  try {
    assertFeatureEnabled(access.plan, 'quickbooksSync');
  } catch (error) {
    return featureGateErrorMessage(error) ?? 'QuickBooks is not included in this plan.';
  }
  return 'QuickBooks is not included in this plan.';
}

export async function beginQuickBooksConnectAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const { membership, auth } = await ownerContext(slug, '/settings/integrations');
  if (!canConnectQuickBooks(membership.role) || !auth?.user.id) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Only%20the%20owner%20can%20connect%20QuickBooks.',
    );
  }
  const admin = createAdminClient();
  const blocked = await quickBooksBlockedMessage(admin, membership.tenantId);
  if (blocked) {
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(blocked)}`);
  }
  const config = readQuickBooksEnv();
  if (config.status !== 'ready') {
    redirect('/settings/integrations?quickbooks=error&message=QuickBooks%20is%20not%20configured.');
  }
  const cryptoError = quickBooksCryptoConfigError();
  if (cryptoError) {
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(cryptoError)}`);
  }
  if (!isQuickBooksOutboundAllowed({ targetUrl: QUICKBOOKS_AUTHORIZE_URL })) {
    redirect(
      `/settings/integrations?quickbooks=error&message=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
    );
  }

  const state = createQuickBooksOAuthState();
  const { error } = await admin.from('tenant_quickbooks_oauth_states').insert({
    tenant_id: membership.tenantId,
    user_id: auth.user.id,
    state_hash: hashQuickBooksOAuthState(state),
    return_slug: membership.tenantSlug,
    expires_at: new Date(Date.now() + QUICKBOOKS_STATE_TTL_MS).toISOString(),
  });
  if (error) {
    const message = isQuickBooksSchemaMissing(error)
      ? 'QuickBooks sync is not available until the database update is applied.'
      : 'QuickBooks connect could not be started.';
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(message)}`);
  }
  redirect(`${getPublicOrigin(null)}/api/quickbooks/start?state=${encodeURIComponent(state)}`);
}

export async function disconnectQuickBooksAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const { membership, auth } = await ownerContext(slug, '/settings/integrations');
  if (!canConnectQuickBooks(membership.role) || !auth?.user.id) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Only%20the%20owner%20can%20disconnect%20QuickBooks.',
    );
  }
  const admin = createAdminClient();
  const blocked = await quickBooksBlockedMessage(admin, membership.tenantId);
  if (blocked) {
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(blocked)}`);
  }

  const { data: row } = await admin
    .from('tenant_quickbooks_connections')
    .select('refresh_token_ciphertext, disconnected_at')
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (
    row &&
    !row.disconnected_at &&
    row.refresh_token_ciphertext &&
    isQuickBooksOutboundAllowed({ targetUrl: QUICKBOOKS_REVOKE_URL })
  ) {
    const config = readQuickBooksEnv();
    if (config.status === 'ready') {
      try {
        const refreshToken = decryptQuickBooksToken(
          membership.tenantId,
          'refresh',
          row.refresh_token_ciphertext,
        );
        await revokeQuickBooksToken({
          clientId: config.clientId,
          clientSecret: config.clientSecret,
          refreshToken,
        });
      } catch {
        // Local disconnect still proceeds. The office can revoke the app in Intuit.
      }
    }
  }

  await admin
    .from('tenant_quickbooks_connections')
    .update({
      disconnected_at: new Date().toISOString(),
      refresh_failed_at: null,
      access_token_ciphertext: null,
      refresh_token_ciphertext: null,
      access_token_expires_at: null,
      refresh_token_expires_at: null,
    })
    .eq('tenant_id', membership.tenantId);
  revalidateQuickBooks();
  redirect('/settings/integrations?quickbooks=disconnected');
}

export async function saveQuickBooksItemAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const itemId = String(formData.get('income_item_id') ?? '').trim();
  const { membership } = await ownerContext(slug, '/settings/integrations');
  if (!canConnectQuickBooks(membership.role)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Only%20the%20owner%20can%20choose%20the%20income%20item.',
    );
  }
  const admin = createAdminClient();
  const blocked = await quickBooksBlockedMessage(admin, membership.tenantId);
  if (blocked) {
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(blocked)}`);
  }
  const { data: row } = await admin
    .from('tenant_quickbooks_connections')
    .select('service_items, disconnected_at')
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!row || row.disconnected_at) {
    redirect('/settings/integrations?quickbooks=error&message=Connect%20QuickBooks%20first.');
  }
  const items = Array.isArray(row.service_items) ? row.service_items : [];
  const match = items.find((item) => {
    const rowItem = item as { id?: unknown; name?: unknown };
    return rowItem.id === itemId && typeof rowItem.name === 'string';
  }) as { id: string; name: string } | undefined;
  if (!match) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Choose%20a%20QuickBooks%20service%20item.',
    );
  }
  await admin
    .from('tenant_quickbooks_connections')
    .update({ income_item_id: match.id, income_item_name: match.name })
    .eq('tenant_id', membership.tenantId);
  await admin
    .from('tenant_quickbooks_record_links')
    .update({
      status: 'pending',
      next_attempt_at: new Date().toISOString(),
      attempt_count: 0,
      sync_claimed_at: null,
    })
    .eq('tenant_id', membership.tenantId)
    .in('local_type', ['invoice', 'payment'])
    .in('status', ['pending', 'failed', 'synced', 'mismatch']);
  revalidateQuickBooks();
  redirect('/settings/integrations?quickbooks=item-saved');
}

export async function saveQuickBooksTaxCodesAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const taxableId = String(formData.get('taxable_tax_code_id') ?? '').trim();
  const nontaxableId = String(formData.get('nontaxable_tax_code_id') ?? '').trim();
  const { membership } = await ownerContext(slug, '/settings/integrations');
  if (!canConnectQuickBooks(membership.role)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Only%20the%20owner%20can%20choose%20QuickBooks%20tax%20codes.',
    );
  }
  const admin = createAdminClient();
  const blocked = await quickBooksBlockedMessage(admin, membership.tenantId);
  if (blocked) {
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(blocked)}`);
  }
  const { data: row, error: loadError } = await admin
    .from('tenant_quickbooks_connections')
    .select('tax_codes, disconnected_at')
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (loadError && isQuickBooksSchemaMissing(loadError)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=QuickBooks%20tax%20codes%20need%20the%20database%20update.',
    );
  }
  if (!row || row.disconnected_at) {
    redirect('/settings/integrations?quickbooks=error&message=Connect%20QuickBooks%20first.');
  }
  const codes = parseQuickBooksTaxCodes(row.tax_codes);
  const taxable = taxableId ? codes.find((code) => code.id === taxableId) : null;
  const nontaxable = nontaxableId ? codes.find((code) => code.id === nontaxableId) : null;
  if ((taxableId && !taxable) || (nontaxableId && !nontaxable)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Choose%20a%20QuickBooks%20tax%20code%20from%20the%20list.',
    );
  }
  if (taxable && nontaxable && taxable.id === nontaxable.id) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Choose%20different%20taxable%20and%20non-taxable%20codes.',
    );
  }
  const { error } = await admin
    .from('tenant_quickbooks_connections')
    .update({
      taxable_tax_code_id: taxable?.id ?? null,
      taxable_tax_code_name: taxable?.name ?? null,
      nontaxable_tax_code_id: nontaxable?.id ?? null,
      nontaxable_tax_code_name: nontaxable?.name ?? null,
    })
    .eq('tenant_id', membership.tenantId);
  if (error && isQuickBooksSchemaMissing(error)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=QuickBooks%20tax%20codes%20need%20the%20database%20update.',
    );
  }
  if (error) {
    redirect(
      '/settings/integrations?quickbooks=error&message=QuickBooks%20tax%20codes%20could%20not%20be%20saved.',
    );
  }
  await admin
    .from('tenant_quickbooks_record_links')
    .update({
      status: 'pending',
      next_attempt_at: new Date().toISOString(),
      attempt_count: 0,
      sync_claimed_at: null,
    })
    .eq('tenant_id', membership.tenantId)
    .eq('local_type', 'invoice')
    .in('status', ['pending', 'failed', 'synced', 'mismatch']);
  revalidateQuickBooks();
  redirect('/settings/integrations?quickbooks=tax-codes-saved');
}

export async function refreshQuickBooksTaxCodesAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const { membership } = await ownerContext(slug, '/settings/integrations');
  if (!canConnectQuickBooks(membership.role)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Only%20the%20owner%20can%20refresh%20QuickBooks%20tax%20codes.',
    );
  }
  if (!isQuickBooksOutboundAllowed()) {
    redirect(
      `/settings/integrations?quickbooks=error&message=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
    );
  }
  const admin = createAdminClient();
  const blocked = await quickBooksBlockedMessage(admin, membership.tenantId);
  if (blocked) {
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(blocked)}`);
  }
  const { data: row } = await admin
    .from('tenant_quickbooks_connections')
    .select('*')
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!row || row.disconnected_at || !row.access_token_ciphertext) {
    redirect('/settings/integrations?quickbooks=error&message=Connect%20QuickBooks%20first.');
  }
  if (!('tax_codes' in row)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=QuickBooks%20tax%20codes%20need%20the%20database%20update.',
    );
  }
  const accessToken = await freshAccessToken(admin, row, new Date());
  const taxCodes = await listQuickBooksTaxCodes({
    environment: row.environment,
    realmId: row.realm_id,
    accessToken,
  });
  const ids = new Set(taxCodes.map((code) => code.id));
  const { error } = await admin
    .from('tenant_quickbooks_connections')
    .update({
      tax_codes: taxCodes,
      ...(row.taxable_tax_code_id && !ids.has(row.taxable_tax_code_id)
        ? { taxable_tax_code_id: null, taxable_tax_code_name: null }
        : {}),
      ...(row.nontaxable_tax_code_id && !ids.has(row.nontaxable_tax_code_id)
        ? { nontaxable_tax_code_id: null, nontaxable_tax_code_name: null }
        : {}),
    })
    .eq('tenant_id', membership.tenantId);
  if (error && isQuickBooksSchemaMissing(error)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=QuickBooks%20tax%20codes%20need%20the%20database%20update.',
    );
  }
  if (error) {
    redirect(
      '/settings/integrations?quickbooks=error&message=QuickBooks%20tax%20codes%20could%20not%20be%20saved.',
    );
  }
  revalidateQuickBooks();
  redirect('/settings/integrations?quickbooks=tax-codes-refreshed');
}

export async function refreshQuickBooksItemsAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const { membership } = await ownerContext(slug, '/settings/integrations');
  if (!canConnectQuickBooks(membership.role)) {
    redirect(
      '/settings/integrations?quickbooks=error&message=Only%20the%20owner%20can%20refresh%20QuickBooks%20items.',
    );
  }
  if (!isQuickBooksOutboundAllowed()) {
    redirect(
      `/settings/integrations?quickbooks=error&message=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
    );
  }
  const admin = createAdminClient();
  const blocked = await quickBooksBlockedMessage(admin, membership.tenantId);
  if (blocked) {
    redirect(`/settings/integrations?quickbooks=error&message=${encodeURIComponent(blocked)}`);
  }
  const { data: row } = await admin
    .from('tenant_quickbooks_connections')
    .select('*')
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!row || row.disconnected_at || !row.access_token_ciphertext) {
    redirect('/settings/integrations?quickbooks=error&message=Connect%20QuickBooks%20first.');
  }
  const accessToken = await freshAccessToken(admin, row, new Date());
  const items = await listQuickBooksServiceItems({
    environment: row.environment,
    realmId: row.realm_id,
    accessToken,
  });
  await admin
    .from('tenant_quickbooks_connections')
    .update({ service_items: items })
    .eq('tenant_id', membership.tenantId);
  revalidateQuickBooks();
  redirect('/settings/integrations?quickbooks=items-refreshed');
}

export async function retryQuickBooksLinkAction(formData: FormData): Promise<void> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const linkId = String(formData.get('link_id') ?? '').trim();
  const { membership } = await ownerContext(slug, '/settings/integrations/quickbooks');
  if (!canReviewQuickBooksSync(membership.role)) {
    redirect(
      '/settings/integrations/quickbooks?quickbooks=error&message=Only%20owners%20and%20admins%20can%20retry%20QuickBooks%20sync.',
    );
  }
  const admin = createAdminClient();
  const blocked = await quickBooksBlockedMessage(admin, membership.tenantId);
  if (blocked) {
    redirect(
      `/settings/integrations/quickbooks?quickbooks=error&message=${encodeURIComponent(blocked)}`,
    );
  }
  const { data: link } = await admin
    .from('tenant_quickbooks_record_links')
    .select('*')
    .eq('tenant_id', membership.tenantId)
    .eq('id', linkId)
    .maybeSingle();
  if (!link) {
    redirect(
      '/settings/integrations/quickbooks?quickbooks=error&message=That%20sync%20record%20was%20not%20found.',
    );
  }
  const now = new Date();
  const retried = retryQuickBooksLink(
    {
      tenantId: link.tenant_id,
      localType: link.local_type,
      localId: link.local_id,
      qboId: link.qbo_id,
      syncToken: link.sync_token,
      status: link.status,
      localTotalCents: link.local_total_cents,
      qboTotalCents: link.qbo_total_cents,
      lastError: link.last_error,
      attemptCount: link.attempt_count,
      nextAttemptAt: link.next_attempt_at,
      claimedAt: link.sync_claimed_at,
    },
    now,
  );
  await admin
    .from('tenant_quickbooks_record_links')
    .update({
      status: retried.status,
      next_attempt_at: retried.nextAttemptAt,
      attempt_count: retried.attemptCount,
      sync_claimed_at: null,
      last_error: null,
    })
    .eq('tenant_id', membership.tenantId)
    .eq('id', link.id);
  const intuitAllowed = isQuickBooksOutboundAllowed();
  if (intuitAllowed) {
    await syncQuickBooksTenant(admin, membership.tenantId, { linkId: link.id, now });
  }
  revalidateQuickBooks();
  redirect(
    intuitAllowed
      ? '/settings/integrations/quickbooks?quickbooks=retried'
      : `/settings/integrations/quickbooks?quickbooks=error&message=${encodeURIComponent(OUTBOUND_SUPPRESSED_MESSAGE)}`,
  );
}
