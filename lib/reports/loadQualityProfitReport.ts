import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildQualityReport,
  type QualityQuote,
  type QualityReport,
} from '@/lib/reports/qualityProfitReport';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';
import {
  loadPagedRowsForIdChunks,
  loadPagedTenantInvoiceRows,
  OUTSTANDING_INVOICE_PAGE_SIZE,
  REPORT_ID_CHUNK_SIZE,
} from '@/lib/billing/outstandingInvoices';

type Admin = SupabaseClient<Database>;

export type QualityLoadResult = { ok: true; report: QualityReport } | { ok: false; error: string };

function queryError(error: { message?: string } | null, label: string): string | null {
  if (!error) return null;
  return error.message?.trim() || `Could not load ${label}.`;
}

function isMissingRatingsTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const text = error.message?.toLowerCase() ?? '';
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (text.includes('tenant_visit_ratings') && text.includes('does not exist')) ||
    isMissingColumnError(error, 'rating')
  );
}

export async function loadQualityProfitReport(
  admin: Admin,
  tenantId: string,
  fromIso: string | null,
  toIso: string | null,
): Promise<QualityLoadResult> {
  const thresholdQuery = admin
    .from('tenant_operational_settings')
    .select('client_rating_low_score_threshold')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  let quotes: Array<{ id: string; customer_id: string; status: string }>;
  let payments: Array<{
    id: string;
    invoice_id: string;
    amount_cents: number;
    stripe_charge_id: string | null;
  }>;
  let refunds: Array<{ id: string; amount_cents: number; stripe_charge_id: string | null }>;
  let events: Array<{
    id: string;
    customer_id: string;
    cleaner_user_id: string | null;
    kind: string;
  }>;
  let invoices: Array<{ id: string; customer_id: string; visit_id: string | null }> = [];
  let ratings: Array<{
    id: string;
    visit_id: string;
    customer_id: string;
    rating: number;
    comment: string | null;
    created_at: string;
  }>;
  let thresholdRes: Awaited<typeof thresholdQuery>;
  try {
    [quotes, payments, refunds, events, thresholdRes] = await Promise.all([
      loadPagedTenantInvoiceRows<{ id: string; customer_id: string; status: string }>((afterId) => {
        let query = admin
          .from('tenant_quotes')
          .select('id, customer_id, status')
          .eq('tenant_id', tenantId)
          .is('superseded_by_quote_id', null)
          .neq('status', 'draft')
          .order('id', { ascending: true })
          .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
        if (fromIso) query = query.gte('created_at', fromIso);
        if (toIso) query = query.lte('created_at', toIso);
        if (afterId) query = query.gt('id', afterId);
        return query;
      }),
      loadPagedTenantInvoiceRows<{
        id: string;
        invoice_id: string;
        amount_cents: number;
        stripe_charge_id: string | null;
      }>((afterId) => {
        let query = admin
          .from('tenant_invoice_payments')
          .select('id, invoice_id, amount_cents, stripe_charge_id')
          .eq('tenant_id', tenantId)
          .order('id', { ascending: true })
          .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
        if (fromIso) query = query.gte('recorded_at', fromIso);
        if (toIso) query = query.lte('recorded_at', toIso);
        if (afterId) query = query.gt('id', afterId);
        return query;
      }),
      loadPagedTenantInvoiceRows<{
        id: string;
        amount_cents: number;
        stripe_charge_id: string | null;
      }>((afterId) => {
        let query = admin
          .from('tenant_stripe_refunds')
          .select('id, amount_cents, stripe_charge_id')
          .eq('tenant_id', tenantId)
          .order('id', { ascending: true })
          .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
        if (fromIso) query = query.gte('created_at', fromIso);
        if (toIso) query = query.lte('created_at', toIso);
        if (afterId) query = query.gt('id', afterId);
        return query;
      }),
      loadPagedTenantInvoiceRows<{
        id: string;
        customer_id: string;
        cleaner_user_id: string | null;
        kind: string;
      }>((afterId) => {
        let query = admin
          .from('tenant_visit_quality_events')
          .select('id, customer_id, cleaner_user_id, kind')
          .eq('tenant_id', tenantId)
          .order('id', { ascending: true })
          .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
        if (fromIso) query = query.gte('occurred_at', fromIso);
        if (toIso) query = query.lte('occurred_at', toIso);
        if (afterId) query = query.gt('id', afterId);
        return query;
      }),
      thresholdQuery,
    ]);
    const invoiceIds = [...new Set(payments.map((row) => row.invoice_id))];
    invoices = await loadPagedRowsForIdChunks<{
      id: string;
      customer_id: string;
      visit_id: string | null;
    }>(invoiceIds, (chunk, afterId) => {
      let query = admin
        .from('tenant_invoices')
        .select('id, customer_id, visit_id')
        .eq('tenant_id', tenantId)
        .in('id', chunk)
        .order('id', { ascending: true })
        .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    });
    try {
      ratings = await loadPagedTenantInvoiceRows<{
        id: string;
        visit_id: string;
        customer_id: string;
        rating: number;
        comment: string | null;
        created_at: string;
      }>((afterId) => {
        let query = admin
          .from('tenant_visit_ratings')
          .select('id, visit_id, customer_id, rating, comment, created_at')
          .eq('tenant_id', tenantId)
          .order('id', { ascending: true })
          .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
        if (fromIso) query = query.gte('created_at', fromIso);
        if (toIso) query = query.lte('created_at', toIso);
        if (afterId) query = query.gt('id', afterId);
        return query;
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const code =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code?: string }).code ?? '')
          : undefined;
      if (!isMissingRatingsTable({ message, code })) throw error;
      ratings = [];
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not load the quality report.',
    };
  }
  const thresholdRaw = thresholdRes.data?.client_rating_low_score_threshold;
  const lowScoreThreshold =
    thresholdRes.error || thresholdRaw == null || thresholdRaw < 1 || thresholdRaw > 5
      ? 3
      : thresholdRaw;
  const visitIds = [
    ...new Set([
      ...invoices.map((invoice) => invoice.visit_id).filter((id): id is string => Boolean(id)),
      ...ratings.map((row) => row.visit_id),
    ]),
  ];
  const assigneeRows: { visit_id: string; user_id: string }[] = [];
  if (visitIds.length > 0) {
    const allowedIds: string[] = [];
    for (let index = 0; index < visitIds.length; index += REPORT_ID_CHUNK_SIZE) {
      const chunk = visitIds.slice(index, index + REPORT_ID_CHUNK_SIZE);
      const visitRes = await admin
        .from('tenant_scheduled_visits')
        .select('id')
        .eq('tenant_id', tenantId)
        .in('id', chunk);
      const visitError = queryError(visitRes.error, 'visits');
      if (visitError) return { ok: false, error: visitError };
      allowedIds.push(...(visitRes.data ?? []).map((row) => row.id));
    }
    for (let index = 0; index < allowedIds.length; index += REPORT_ID_CHUNK_SIZE) {
      const chunk = allowedIds.slice(index, index + REPORT_ID_CHUNK_SIZE);
      let from = 0;
      for (;;) {
        const assigneeRes = await admin
          .from('tenant_scheduled_visit_assignees')
          .select('visit_id, user_id')
          .in('visit_id', chunk)
          .order('visit_id', { ascending: true })
          .order('user_id', { ascending: true })
          .range(from, from + OUTSTANDING_INVOICE_PAGE_SIZE - 1);
        const assigneeError = queryError(assigneeRes.error, 'assignees');
        if (assigneeError) return { ok: false, error: assigneeError };
        const page = assigneeRes.data ?? [];
        assigneeRows.push(...page);
        if (page.length < OUTSTANDING_INVOICE_PAGE_SIZE) break;
        from += OUTSTANDING_INVOICE_PAGE_SIZE;
      }
    }
  }

  const customerIds = [
    ...new Set([
      ...quotes.map((row) => row.customer_id),
      ...invoices.map((row) => row.customer_id),
      ...events.map((row) => row.customer_id),
      ...ratings.map((row) => row.customer_id),
    ]),
  ];
  const cleanerIds = [
    ...new Set([
      ...(assigneeRows ?? []).map((row) => row.user_id),
      ...events.map((row) => row.cleaner_user_id).filter((id): id is string => Boolean(id)),
    ]),
  ];

  let customers: Array<{
    id: string;
    customer_identities: {
      first_name: string | null;
      last_name: string | null;
      full_name: string | null;
    } | null;
  }> = [];
  const profiles: Array<{ user_id: string; display_name: string | null }> = [];
  try {
    customers = await loadPagedRowsForIdChunks(customerIds, (chunk, afterId) => {
      let query = admin
        .from('customers')
        .select('id, customer_identities(first_name, last_name, full_name)')
        .eq('tenant_id', tenantId)
        .in('id', chunk)
        .order('id', { ascending: true })
        .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query as PromiseLike<{
        data: Array<{
          id: string;
          customer_identities: {
            first_name: string | null;
            last_name: string | null;
            full_name: string | null;
          } | null;
        }> | null;
        error: { message: string } | null;
      }>;
    });
    for (let index = 0; index < cleanerIds.length; index += REPORT_ID_CHUNK_SIZE) {
      const chunk = cleanerIds.slice(index, index + REPORT_ID_CHUNK_SIZE);
      let afterId: string | null = null;
      for (;;) {
        let query = admin
          .from('user_profiles')
          .select('user_id, display_name')
          .in('user_id', chunk)
          .order('user_id', { ascending: true })
          .limit(OUTSTANDING_INVOICE_PAGE_SIZE);
        if (afterId) query = query.gt('user_id', afterId);
        const profileRes = await query;
        const profileError = queryError(profileRes.error, 'cleaners');
        if (profileError) return { ok: false, error: profileError };
        const page = profileRes.data ?? [];
        profiles.push(...page);
        if (page.length < OUTSTANDING_INVOICE_PAGE_SIZE) break;
        afterId = page[page.length - 1]!.user_id;
      }
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not load clients.',
    };
  }

  const customerNames: Record<string, string> = {};
  for (const customer of customers ?? []) {
    const identity = customer.customer_identities;
    customerNames[customer.id] = formatCustomerDisplayName(
      Array.isArray(identity) ? (identity[0] ?? {}) : (identity ?? {}),
    );
  }
  const cleanerNames: Record<string, string> = {};
  for (const profile of profiles ?? []) {
    cleanerNames[profile.user_id] = profile.display_name?.trim() || 'Cleaner';
  }

  return {
    ok: true,
    report: buildQualityReport({
      quotes: quotes.map((row) => ({
        customerId: row.customer_id,
        status: row.status as QualityQuote['status'],
      })),
      payments: payments.map((row) => ({
        invoiceId: row.invoice_id,
        amountCents: row.amount_cents,
        chargeId: row.stripe_charge_id,
      })),
      invoices: invoices.map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        visitId: row.visit_id,
      })),
      events: events.map((row) => ({
        customerId: row.customer_id,
        cleanerUserId: row.cleaner_user_id,
        kind: row.kind === 'reclean' ? 'reclean' : 'complaint',
      })),
      refunds: refunds.map((row) => ({
        amountCents: row.amount_cents,
        chargeId: row.stripe_charge_id,
      })),
      assignees: (assigneeRows ?? []).map((row) => ({
        visitId: row.visit_id,
        userId: row.user_id,
      })),
      customerNames,
      cleanerNames,
      ratings: ratings.map((row) => ({
        visitId: row.visit_id,
        customerId: row.customer_id,
        rating: row.rating,
        comment: row.comment,
        createdAt: row.created_at,
      })),
      lowScoreThreshold,
    }),
  };
}
