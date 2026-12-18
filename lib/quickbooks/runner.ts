import type { SupabaseClient } from '@supabase/supabase-js';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';
import type { Database } from '@/lib/supabase/database.types';
import { OutboundSuppressedError } from '@/lib/outbound/suppression';
import { loadQuickBooksSyncAccess } from '@/lib/quickbooks/access';
import { quickBooksEnvironmentAllowed, readQuickBooksEnv } from '@/lib/quickbooks/config';
import { decryptQuickBooksToken, encryptQuickBooksToken } from '@/lib/quickbooks/crypto';
import { accessTokenNeedsRefresh, refreshQuickBooksAccessToken } from '@/lib/quickbooks/oauth';
import { QUICKBOOKS_CLAIM_MS } from '@/lib/quickbooks/policy';
import {
  quickBooksDependencyFailure,
  runQuickBooksBatch,
  type QuickBooksBatchRecord,
} from '@/lib/quickbooks/runBatch';
import {
  connectionHasQuickBooksTaxColumns,
  invoiceSalesTaxCents,
  quickBooksTaxMappingFromConnection,
  parseQuickBooksTaxCodes,
  type QuickBooksTaxCode,
} from '@/lib/quickbooks/taxCodes';

type Admin = SupabaseClient<Database>;
type FetchLike = typeof fetch;

export function isQuickBooksSchemaMissing(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  const text = error.message?.toLowerCase() ?? '';
  if (error.code === '42P01' || error.code === 'PGRST205' || text.includes('tenant_quickbooks')) {
    return true;
  }
  return (
    (error.code === '42703' || error.code === 'PGRST204') &&
    (text.includes('quickbooks') || text.includes('tax_code'))
  );
}

type ConnectionRow = Database['public']['Tables']['tenant_quickbooks_connections']['Row'];
type LinkRow = Database['public']['Tables']['tenant_quickbooks_record_links']['Row'];

export type QuickBooksConnectionView = {
  realmId: string;
  environment: ConnectionRow['environment'];
  incomeItemId: string | null;
  incomeItemName: string | null;
  companyName: string | null;
  serviceItems: { id: string; name: string }[];
  taxCodes: QuickBooksTaxCode[];
  taxableTaxCodeId: string | null;
  taxableTaxCodeName: string | null;
  nontaxableTaxCodeId: string | null;
  nontaxableTaxCodeName: string | null;
  taxCodesAvailable: boolean;
  disconnectedAt: string | null;
  refreshFailedAt: string | null;
  connected: boolean;
};

export function parseServiceItems(value: unknown): { id: string; name: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const item = row as { id?: unknown; name?: unknown };
    if (typeof item.id !== 'string' || typeof item.name !== 'string') return [];
    return [{ id: item.id, name: item.name }];
  });
}

const PUBLIC_CONNECTION_COLUMNS =
  'realm_id, environment, income_item_id, income_item_name, company_name, service_items, disconnected_at, refresh_failed_at';

const TAX_CODE_COLUMNS =
  'tax_codes, taxable_tax_code_id, taxable_tax_code_name, nontaxable_tax_code_id, nontaxable_tax_code_name';

export async function loadQuickBooksConnection(
  admin: Admin,
  tenantId: string,
): Promise<{ view: QuickBooksConnectionView | null; missing: boolean }> {
  const { data, error } = await admin
    .from('tenant_quickbooks_connections')
    .select(PUBLIC_CONNECTION_COLUMNS)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (isQuickBooksSchemaMissing(error)) return { view: null, missing: true };
  if (error) throw new Error('QuickBooks connection could not be loaded.');
  if (!data) return { view: null, missing: false };
  const tax = await admin
    .from('tenant_quickbooks_connections')
    .select(TAX_CODE_COLUMNS)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  const taxCodesAvailable = !tax.error;
  if (tax.error && !isQuickBooksSchemaMissing(tax.error)) {
    throw new Error('QuickBooks connection could not be loaded.');
  }
  const taxRow = tax.data;
  return {
    view: {
      realmId: data.realm_id,
      environment: data.environment,
      incomeItemId: data.income_item_id,
      incomeItemName: data.income_item_name,
      companyName: data.company_name,
      serviceItems: parseServiceItems(data.service_items),
      taxCodes: taxCodesAvailable ? parseQuickBooksTaxCodes(taxRow?.tax_codes) : [],
      taxableTaxCodeId: taxRow?.taxable_tax_code_id ?? null,
      taxableTaxCodeName: taxRow?.taxable_tax_code_name ?? null,
      nontaxableTaxCodeId: taxRow?.nontaxable_tax_code_id ?? null,
      nontaxableTaxCodeName: taxRow?.nontaxable_tax_code_name ?? null,
      taxCodesAvailable,
      disconnectedAt: data.disconnected_at,
      refreshFailedAt: data.refresh_failed_at,
      connected: data.disconnected_at == null,
    },
    missing: false,
  };
}

async function salesTaxCentsForInvoice(
  admin: Admin,
  tenantId: string,
  invoice: { quote_id: string | null; amount_cents: number },
): Promise<number> {
  if (!invoice.quote_id) return 0;
  const { data: quote } = await admin
    .from('tenant_quotes')
    .select('tax_mode, tax_rate_bps, quote_discount_kind, quote_discount_value')
    .eq('tenant_id', tenantId)
    .eq('id', invoice.quote_id)
    .maybeSingle();
  if (!quote) return 0;
  const { data: lines } = await admin
    .from('tenant_quote_line_items')
    .select('amount_cents, line_discount_kind, line_discount_value')
    .eq('tenant_id', tenantId)
    .eq('quote_id', invoice.quote_id);
  return invoiceSalesTaxCents({
    invoiceAmountCents: invoice.amount_cents,
    quote,
    lines: lines ?? [],
  });
}

async function qboIdFor(
  admin: Admin,
  tenantId: string,
  localType: LinkRow['local_type'],
  localId: string,
): Promise<string | null> {
  const { data } = await admin
    .from('tenant_quickbooks_record_links')
    .select('qbo_id')
    .eq('tenant_id', tenantId)
    .eq('local_type', localType)
    .eq('local_id', localId)
    .maybeSingle();
  return data?.qbo_id ?? null;
}

async function recordFromLink(admin: Admin, link: LinkRow): Promise<QuickBooksBatchRecord | null> {
  if (link.local_type === 'customer') {
    const { data: customer } = await admin
      .from('customers')
      .select('id, customer_identity_id')
      .eq('tenant_id', link.tenant_id)
      .eq('id', link.local_id)
      .maybeSingle();
    if (!customer) return null;
    const [{ data: identity }, { data: profile }] = await Promise.all([
      admin
        .from('customer_identities')
        .select('first_name, last_name, full_name, email, phone')
        .eq('id', customer.customer_identity_id)
        .maybeSingle(),
      admin
        .from('tenant_customer_profiles')
        .select('company_name')
        .eq('tenant_id', link.tenant_id)
        .eq('customer_id', customer.id)
        .maybeSingle(),
    ]);
    return {
      id: link.id,
      tenantId: link.tenant_id,
      localType: 'customer',
      localId: link.local_id,
      externalKey: link.external_key,
      qboId: link.qbo_id,
      syncToken: link.sync_token,
      qboType: 'Customer',
      localTotalCents: null,
      invoiceStatus: null,
      bounced: false,
      displayName: formatCustomerDisplayName(identity ?? {}),
      email: identity?.email ?? null,
      phone: identity?.phone ?? null,
      companyName: profile?.company_name ?? null,
      customerQboId: null,
      invoiceQboId: null,
      status: link.status,
      attemptCount: link.attempt_count,
      nextAttemptAt: link.next_attempt_at,
      claimedAt: link.sync_claimed_at,
      qboTotalCents: link.qbo_total_cents,
      lastError: link.last_error,
      customerLocalId: customer.id,
      invoiceLocalId: null,
    };
  }

  if (link.local_type === 'invoice') {
    const { data: invoice } = await admin
      .from('tenant_invoices')
      .select('id, customer_id, status, amount_cents, title, quote_id')
      .eq('tenant_id', link.tenant_id)
      .eq('id', link.local_id)
      .maybeSingle();
    if (!invoice) return null;
    return {
      id: link.id,
      tenantId: link.tenant_id,
      localType: 'invoice',
      localId: link.local_id,
      externalKey: link.external_key,
      qboId: link.qbo_id,
      syncToken: link.sync_token,
      qboType: 'Invoice',
      localTotalCents: invoice.status === 'void' ? 0 : invoice.amount_cents,
      taxCents:
        invoice.status === 'void'
          ? 0
          : await salesTaxCentsForInvoice(admin, link.tenant_id, invoice),
      invoiceStatus: invoice.status,
      bounced: false,
      displayName: invoice.title || 'Invoice',
      email: null,
      phone: null,
      companyName: null,
      customerQboId: await qboIdFor(admin, link.tenant_id, 'customer', invoice.customer_id),
      invoiceQboId: null,
      status: link.status,
      attemptCount: link.attempt_count,
      nextAttemptAt: link.next_attempt_at,
      claimedAt: link.sync_claimed_at,
      qboTotalCents: link.qbo_total_cents,
      lastError: link.last_error,
      customerLocalId: invoice.customer_id,
      invoiceLocalId: null,
    };
  }

  const { data: payment } = await admin
    .from('tenant_invoice_payments')
    .select('id, invoice_id, amount_cents, bounced_at')
    .eq('tenant_id', link.tenant_id)
    .eq('id', link.local_id)
    .maybeSingle();
  if (!payment) return null;
  const { data: invoice } = await admin
    .from('tenant_invoices')
    .select('customer_id')
    .eq('tenant_id', link.tenant_id)
    .eq('id', payment.invoice_id)
    .maybeSingle();
  const bounced = payment.bounced_at != null;
  return {
    id: link.id,
    tenantId: link.tenant_id,
    localType: 'payment',
    localId: link.local_id,
    externalKey: link.external_key,
    qboId: link.qbo_id,
    syncToken: link.sync_token,
    qboType:
      link.qbo_type === 'RefundReceipt' || payment.amount_cents < 0 ? 'RefundReceipt' : 'Payment',
    localTotalCents: bounced ? 0 : payment.amount_cents,
    invoiceStatus: null,
    bounced,
    displayName: payment.amount_cents < 0 ? 'Refund' : 'Payment',
    email: null,
    phone: null,
    companyName: null,
    customerQboId: invoice
      ? await qboIdFor(admin, link.tenant_id, 'customer', invoice.customer_id)
      : null,
    invoiceQboId: await qboIdFor(admin, link.tenant_id, 'invoice', payment.invoice_id),
    status: link.status,
    attemptCount: link.attempt_count,
    nextAttemptAt: link.next_attempt_at,
    claimedAt: link.sync_claimed_at,
    qboTotalCents: link.qbo_total_cents,
    lastError: link.last_error,
    customerLocalId: invoice?.customer_id ?? null,
    invoiceLocalId: payment.invoice_id,
  };
}

export async function freshAccessToken(
  admin: Admin,
  row: ConnectionRow,
  now: Date,
  fetchImpl?: FetchLike,
): Promise<string> {
  const access = decryptQuickBooksToken(row.tenant_id, 'access', row.access_token_ciphertext ?? '');
  const refresh = decryptQuickBooksToken(
    row.tenant_id,
    'refresh',
    row.refresh_token_ciphertext ?? '',
  );
  if (!quickBooksEnvironmentAllowed(row.environment)) {
    throw new Error('QuickBooks production is only available when the app environment is prod.');
  }
  if (!row.access_token_expires_at || !accessTokenNeedsRefresh(row.access_token_expires_at, now)) {
    return access;
  }
  const config = readQuickBooksEnv();
  if (config.status !== 'ready') {
    throw new Error('QuickBooks is not configured.');
  }
  let tokens;
  try {
    tokens = await refreshQuickBooksAccessToken({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      refreshToken: refresh,
      fetchImpl,
    });
  } catch (error) {
    if (!(error instanceof OutboundSuppressedError)) {
      await admin
        .from('tenant_quickbooks_connections')
        .update({ refresh_failed_at: now.toISOString() })
        .eq('tenant_id', row.tenant_id)
        .eq('realm_id', row.realm_id)
        .is('disconnected_at', null);
    }
    throw error;
  }
  const { error } = await admin
    .from('tenant_quickbooks_connections')
    .update({
      access_token_ciphertext: encryptQuickBooksToken(row.tenant_id, 'access', tokens.accessToken),
      refresh_token_ciphertext: encryptQuickBooksToken(
        row.tenant_id,
        'refresh',
        tokens.refreshToken,
      ),
      access_token_expires_at: new Date(now.getTime() + tokens.expiresIn * 1000).toISOString(),
      refresh_token_expires_at: new Date(
        now.getTime() + tokens.refreshExpiresIn * 1000,
      ).toISOString(),
      refresh_failed_at: null,
    })
    .eq('tenant_id', row.tenant_id)
    .eq('realm_id', row.realm_id)
    .is('disconnected_at', null);
  if (error) throw new Error('QuickBooks token refresh could not be saved.');
  return tokens.accessToken;
}

async function claimLink(admin: Admin, link: LinkRow, now: Date): Promise<boolean> {
  const claimedAt = now.toISOString();
  let query = admin
    .from('tenant_quickbooks_record_links')
    .update({ sync_claimed_at: claimedAt })
    .eq('id', link.id)
    .eq('tenant_id', link.tenant_id);
  query = link.sync_claimed_at
    ? query.eq('sync_claimed_at', link.sync_claimed_at)
    : query.is('sync_claimed_at', null);
  const { data, error } = await query.select('id');
  if (error) return false;
  return (data?.length ?? 0) === 1;
}

function dependencyKey(localType: QuickBooksBatchRecord['localType'], localId: string): string {
  return `${localType}:${localId}`;
}

async function loadDependencyLink(
  admin: Admin,
  tenantId: string,
  localType: 'customer' | 'invoice',
  localId: string,
): Promise<LinkRow | null> {
  const { data, error } = await admin
    .from('tenant_quickbooks_record_links')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('local_type', localType)
    .eq('local_id', localId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

function rememberKnownQboId(
  records: QuickBooksBatchRecord[],
  localType: 'customer' | 'invoice',
  localId: string,
  qboId: string,
): void {
  for (const record of records) {
    if (localType === 'customer' && record.customerLocalId === localId && !record.customerQboId) {
      record.customerQboId = qboId;
    }
    if (localType === 'invoice' && record.invoiceLocalId === localId && !record.invoiceQboId) {
      record.invoiceQboId = qboId;
    }
  }
}

/**
 * Invoice and payment rows selected alone (Retry, or a cron page that did not
 * include the customer) still push that customer in this run. A payment also
 * pulls its invoice when QuickBooks does not have that invoice yet.
 */
async function includeQuickBooksDependencies(
  admin: Admin,
  tenantId: string,
  records: QuickBooksBatchRecord[],
  now: Date,
  blocked: Map<string, string>,
): Promise<void> {
  const seen = new Set(records.map((record) => dependencyKey(record.localType, record.localId)));
  const queue = [...records];
  let guard = 0;
  while (queue.length > 0 && guard < 200) {
    guard += 1;
    const record = queue.shift();
    if (!record || record.localType === 'customer') continue;

    const needs: Array<{ localType: 'customer' | 'invoice'; localId: string }> = [];
    if (!record.customerQboId && record.customerLocalId) {
      needs.push({ localType: 'customer', localId: record.customerLocalId });
    }
    if (
      record.localType === 'payment' &&
      !record.invoiceQboId &&
      record.invoiceLocalId &&
      (record.localTotalCents ?? 0) >= 0
    ) {
      needs.push({ localType: 'invoice', localId: record.invoiceLocalId });
    }

    for (const need of needs) {
      const key = dependencyKey(need.localType, need.localId);
      if (seen.has(key)) continue;
      seen.add(key);
      const link = await loadDependencyLink(admin, tenantId, need.localType, need.localId);
      if (!link) {
        blocked.set(
          record.id,
          quickBooksDependencyFailure(
            need.localType === 'customer' ? 'Customer' : 'Invoice',
            need.localType === 'customer'
              ? 'This customer has no QuickBooks sync row.'
              : 'This invoice has no QuickBooks sync row.',
          ),
        );
        continue;
      }
      if (link.qbo_id) {
        rememberKnownQboId(records, need.localType, need.localId, link.qbo_id);
        continue;
      }
      const claimed = await claimLink(admin, link, now);
      if (!claimed) continue;
      const dependency = await recordFromLink(admin, link);
      if (!dependency) {
        await admin
          .from('tenant_quickbooks_record_links')
          .update({ sync_claimed_at: null })
          .eq('id', link.id)
          .eq('tenant_id', tenantId);
        blocked.set(
          record.id,
          quickBooksDependencyFailure(
            need.localType === 'customer' ? 'Customer' : 'Invoice',
            need.localType === 'customer'
              ? 'This customer could not be loaded.'
              : 'This invoice could not be loaded.',
          ),
        );
        continue;
      }
      dependency.claimedAt = now.toISOString();
      records.push(dependency);
      queue.push(dependency);
    }
  }
}

export async function syncQuickBooksTenant(
  admin: Admin,
  tenantId: string,
  options?: { linkId?: string; fetchImpl?: FetchLike; now?: Date; limit?: number },
): Promise<{ processed: number; failed: number; mismatched: number }> {
  const now = options?.now ?? new Date();
  const access = await loadQuickBooksSyncAccess(admin, tenantId);
  if (!access.allowed) return { processed: 0, failed: 0, mismatched: 0 };
  const { data: row, error } = await admin
    .from('tenant_quickbooks_connections')
    .select('*')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw new Error('QuickBooks connection could not be loaded.');
  if (!row || row.disconnected_at || row.refresh_failed_at) {
    return { processed: 0, failed: 0, mismatched: 0 };
  }
  if (!quickBooksEnvironmentAllowed(row.environment)) {
    return { processed: 0, failed: 0, mismatched: 0 };
  }

  const accessToken = await freshAccessToken(admin, row, now, options?.fetchImpl);
  const stale = new Date(now.getTime() - QUICKBOOKS_CLAIM_MS).toISOString();
  let linkQuery = admin
    .from('tenant_quickbooks_record_links')
    .select('*')
    .eq('tenant_id', tenantId)
    .in('status', ['pending', 'failed'])
    .lte('next_attempt_at', now.toISOString())
    .or(`sync_claimed_at.is.null,sync_claimed_at.lt.${stale}`)
    .order('next_attempt_at', { ascending: true })
    .limit(options?.limit ?? 40);
  if (options?.linkId) {
    linkQuery = admin
      .from('tenant_quickbooks_record_links')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', options.linkId)
      .limit(1);
  }
  const { data: links, error: linkError } = await linkQuery;
  if (linkError) throw new Error('QuickBooks queue could not be loaded.');

  const records: QuickBooksBatchRecord[] = [];
  for (const link of links ?? []) {
    const claimed = await claimLink(admin, link, now);
    if (!claimed) continue;
    const record = await recordFromLink(admin, link);
    if (!record) continue;
    record.claimedAt = now.toISOString();
    records.push(record);
  }

  const blocked = new Map<string, string>();
  await includeQuickBooksDependencies(admin, tenantId, records, now, blocked);

  const outcomes = await runQuickBooksBatch({
    connectionTenantId: tenantId,
    environment: row.environment,
    realmId: row.realm_id,
    accessToken,
    incomeItemId: row.income_item_id,
    incomeItemName: row.income_item_name,
    taxMapping: connectionHasQuickBooksTaxColumns(row)
      ? quickBooksTaxMappingFromConnection(row)
      : null,
    records,
    now,
    fetchImpl: options?.fetchImpl,
    blocked,
  });

  let failed = 0;
  let mismatched = 0;
  for (const outcome of outcomes) {
    if (outcome.result.outcome === 'failed') failed += 1;
    if (outcome.result.outcome === 'mismatch') mismatched += 1;
    await admin
      .from('tenant_quickbooks_record_links')
      .update({
        qbo_id: outcome.next.qboId,
        sync_token: outcome.next.syncToken,
        qbo_type: outcome.result.qboType,
        status: outcome.next.status,
        local_total_cents: outcome.next.localTotalCents,
        qbo_total_cents: outcome.next.qboTotalCents,
        last_error: outcome.next.lastError,
        attempt_count: outcome.next.attemptCount,
        next_attempt_at: outcome.next.nextAttemptAt,
        sync_claimed_at: null,
        ...(outcome.result.outcome === 'success' ? { last_synced_at: now.toISOString() } : {}),
      })
      .eq('id', outcome.id)
      .eq('tenant_id', tenantId);
    await admin.from('tenant_quickbooks_sync_log').insert({
      tenant_id: tenantId,
      link_id: outcome.id,
      local_type: outcome.localType,
      local_id: outcome.localId,
      action: outcome.result.action,
      outcome: outcome.result.outcome,
      error_message: outcome.result.error,
    });
  }
  return { processed: outcomes.length, failed, mismatched };
}

export async function syncAllQuickBooksConnections(
  admin: Admin,
  fetchImpl?: FetchLike,
): Promise<{ tenants: number; processed: number; failed: number; mismatched: number }> {
  const now = new Date();
  await admin
    .from('tenant_quickbooks_oauth_states')
    .delete()
    .lt('expires_at', new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString());

  const { data: connections, error } = await admin
    .from('tenant_quickbooks_connections')
    .select('tenant_id')
    .is('disconnected_at', null)
    .limit(50);
  if (error) throw new Error('QuickBooks connections could not be loaded.');

  let processed = 0;
  let failed = 0;
  let mismatched = 0;
  let remaining = 40;
  for (const connection of connections ?? []) {
    if (remaining <= 0) break;
    try {
      const result = await syncQuickBooksTenant(admin, connection.tenant_id, {
        fetchImpl,
        now,
        limit: remaining,
      });
      processed += result.processed;
      failed += result.failed;
      mismatched += result.mismatched;
      remaining -= result.processed;
    } catch (error) {
      if (error instanceof OutboundSuppressedError) throw error;
      failed += 1;
    }
  }
  return { tenants: connections?.length ?? 0, processed, failed, mismatched };
}
