import type { SupabaseClient } from '@supabase/supabase-js';
import { buildQualityReport, type QualityReport } from '@/lib/reports/qualityProfitReport';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';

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
  let quotesQuery = admin
    .from('tenant_quotes')
    .select('customer_id, status')
    .eq('tenant_id', tenantId)
    .is('superseded_by_quote_id', null)
    .neq('status', 'draft');
  if (fromIso) quotesQuery = quotesQuery.gte('created_at', fromIso);
  if (toIso) quotesQuery = quotesQuery.lte('created_at', toIso);

  let paymentsQuery = admin
    .from('tenant_invoice_payments')
    .select('invoice_id, amount_cents, stripe_charge_id')
    .eq('tenant_id', tenantId);
  if (fromIso) paymentsQuery = paymentsQuery.gte('recorded_at', fromIso);
  if (toIso) paymentsQuery = paymentsQuery.lte('recorded_at', toIso);

  let refundsQuery = admin
    .from('tenant_stripe_refunds')
    .select('amount_cents, stripe_charge_id')
    .eq('tenant_id', tenantId);
  if (fromIso) refundsQuery = refundsQuery.gte('created_at', fromIso);
  if (toIso) refundsQuery = refundsQuery.lte('created_at', toIso);

  let eventsQuery = admin
    .from('tenant_visit_quality_events')
    .select('customer_id, cleaner_user_id, kind')
    .eq('tenant_id', tenantId);
  if (fromIso) eventsQuery = eventsQuery.gte('occurred_at', fromIso);
  if (toIso) eventsQuery = eventsQuery.lte('occurred_at', toIso);

  let ratingsQuery = admin
    .from('tenant_visit_ratings')
    .select('visit_id, customer_id, rating, comment, created_at')
    .eq('tenant_id', tenantId);
  if (fromIso) ratingsQuery = ratingsQuery.gte('created_at', fromIso);
  if (toIso) ratingsQuery = ratingsQuery.lte('created_at', toIso);

  const thresholdQuery = admin
    .from('tenant_operational_settings')
    .select('client_rating_low_score_threshold')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  const [quotesRes, paymentsRes, refundsRes, eventsRes, invoicesRes, ratingsRes, thresholdRes] =
    await Promise.all([
      quotesQuery,
      paymentsQuery,
      refundsQuery,
      eventsQuery,
      admin.from('tenant_invoices').select('id, customer_id, visit_id').eq('tenant_id', tenantId),
      ratingsQuery,
      thresholdQuery,
    ]);

  const failed = [
    queryError(quotesRes.error, 'quotes'),
    queryError(paymentsRes.error, 'payments'),
    queryError(refundsRes.error, 'refunds'),
    queryError(eventsRes.error, 'quality events'),
    queryError(invoicesRes.error, 'invoices'),
  ].find((message) => message != null);
  if (failed) return { ok: false, error: failed };

  const events = eventsRes.data ?? [];
  const payments = paymentsRes.data ?? [];
  const invoices = invoicesRes.data ?? [];
  const ratings = isMissingRatingsTable(ratingsRes.error) ? [] : (ratingsRes.data ?? []);
  if (ratingsRes.error && !isMissingRatingsTable(ratingsRes.error)) {
    return {
      ok: false,
      error: queryError(ratingsRes.error, 'ratings') ?? 'Could not load ratings.',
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
  let assigneeRows: { visit_id: string; user_id: string }[] = [];
  if (visitIds.length > 0) {
    const visitRes = await admin
      .from('tenant_scheduled_visits')
      .select('id')
      .eq('tenant_id', tenantId)
      .in('id', visitIds);
    const visitError = queryError(visitRes.error, 'visits');
    if (visitError) return { ok: false, error: visitError };
    const allowedIds = (visitRes.data ?? []).map((row) => row.id);
    const assigneeRes =
      allowedIds.length > 0
        ? await admin
            .from('tenant_scheduled_visit_assignees')
            .select('visit_id, user_id')
            .in('visit_id', allowedIds)
        : { data: [] as { visit_id: string; user_id: string }[], error: null };
    const assigneeError = queryError(assigneeRes.error, 'assignees');
    if (assigneeError) return { ok: false, error: assigneeError };
    assigneeRows = assigneeRes.data ?? [];
  }

  const customerIds = [
    ...new Set([
      ...(quotesRes.data ?? []).map((row) => row.customer_id),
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

  const [customersRes, profilesRes] = await Promise.all([
    customerIds.length > 0
      ? admin
          .from('customers')
          .select('id, customer_identities(first_name, last_name, full_name)')
          .eq('tenant_id', tenantId)
          .in('id', customerIds)
      : Promise.resolve({
          data: [] as {
            id: string;
            customer_identities: {
              first_name: string | null;
              last_name: string | null;
              full_name: string | null;
            } | null;
          }[],
          error: null,
        }),
    cleanerIds.length > 0
      ? admin.from('user_profiles').select('user_id, display_name').in('user_id', cleanerIds)
      : Promise.resolve({
          data: [] as { user_id: string; display_name: string | null }[],
          error: null,
        }),
  ]);
  const nameError =
    queryError(customersRes.error, 'clients') ?? queryError(profilesRes.error, 'cleaners');
  if (nameError) return { ok: false, error: nameError };
  const customers = customersRes.data;
  const profiles = profilesRes.data;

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
      quotes: (quotesRes.data ?? []).map((row) => ({
        customerId: row.customer_id,
        status: row.status,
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
      refunds: (refundsRes.data ?? []).map((row) => ({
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
