import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';
import { loadQuotePickerEligibleCustomerIds } from '@/lib/tenant/quoteCustomerPicker';
import { loadRequireConsultationBeforeQuote } from '@/lib/tenant/customerConsultation';
import {
  BILLING_IMPORT_MIGRATION_MESSAGE,
  isMissingBillingImportSchema,
} from '@/lib/tenant/billingImport/schema';
import type { BillingCustomer } from '@/lib/tenant/billingImport/matchExisting';
import type {
  ExistingImportedInvoice,
  ExistingImportedQuote,
  ExistingNativeInvoice,
  ExistingNativeQuote,
} from '@/lib/tenant/billingImport/types';

type Admin = SupabaseClient<Database>;
const PAGE_SIZE = 1000;

type IdentityJoin = {
  email: string | null;
  phone: string | null;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
};

function oneRecord<T>(value: T | T[] | null): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value;
}

async function loadPagedById<T extends { id: string }>(
  fetchPage: (
    afterId: string | null,
  ) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) {
      if (isMissingBillingImportSchema(error)) {
        throw new Error(BILLING_IMPORT_MIGRATION_MESSAGE);
      }
      throw new Error(error.message);
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    afterId = page[page.length - 1]!.id;
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function loadBillingImportCustomers(
  admin: Admin,
  tenantId: string,
): Promise<BillingCustomer[]> {
  const eligible = await loadQuotePickerEligibleCustomerIds(admin, tenantId);
  if (eligible.error) throw new Error(eligible.error);
  const requireConsultation = await loadRequireConsultationBeforeQuote(admin, tenantId);
  const completed = new Set<string>();
  if (requireConsultation) {
    const visits = await loadPagedById<{ id: string; customer_id: string }>((afterId) => {
      let query = admin
        .from('tenant_scheduled_visits')
        .select('id, customer_id')
        .eq('tenant_id', tenantId)
        .eq('visit_purpose', 'consultation')
        .eq('status', 'completed')
        .order('id', { ascending: true })
        .limit(PAGE_SIZE);
      if (afterId) query = query.gt('id', afterId);
      return query;
    });
    for (const visit of visits) completed.add(visit.customer_id);
  }

  const rows = await loadPagedById<{
    id: string;
    external_ref: string | null;
    status: string;
    customer_identities: IdentityJoin | IdentityJoin[] | null;
    tenant_customer_properties: Array<{
      id: string;
      address_line1: string | null;
      postal_code: string | null;
      is_primary: boolean | null;
    }> | null;
  }>((afterId) => {
    let query = admin
      .from('customers')
      .select(
        `
        id,
        external_ref,
        status,
        customer_identities (
          email,
          phone,
          first_name,
          last_name,
          full_name
        ),
        tenant_customer_properties (
          id,
          address_line1,
          postal_code,
          is_primary
        )
      `,
      )
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });

  return rows.map((row) => {
    const identity = oneRecord(row.customer_identities);
    const properties = Array.isArray(row.tenant_customer_properties)
      ? row.tenant_customer_properties
      : [];
    return {
      customerId: row.id,
      externalRef: row.external_ref,
      email: identity?.email ?? null,
      phone: identity?.phone ? (normalizePhoneToE164(identity.phone) ?? identity.phone) : null,
      firstName: identity?.first_name ?? null,
      lastName: identity?.last_name ?? null,
      status: row.status,
      displayName: formatCustomerDisplayName(identity ?? {}),
      eligibleForQuote: eligible.ids.has(row.id),
      consultationBlocked: requireConsultation && !completed.has(row.id),
      properties: properties.map((property) => ({
        propertyId: property.id,
        addressLine1: property.address_line1,
        postalCode: property.postal_code,
        isPrimary: Boolean(property.is_primary),
      })),
    };
  });
}

export async function loadImportedQuotes(
  admin: Admin,
  tenantId: string,
): Promise<ExistingImportedQuote[]> {
  const rows = await loadPagedById<{
    id: string;
    imported_quote_id: string | null;
    imported_source: string | null;
    amount_cents: number | null;
    customer_id: string;
    title: string;
    status: string;
  }>((afterId) => {
    let query = admin
      .from('tenant_quotes')
      .select('id, imported_quote_id, imported_source, amount_cents, customer_id, title, status')
      .eq('tenant_id', tenantId)
      .not('imported_quote_id', 'is', null)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  return rows
    .filter((row) => row.imported_quote_id && row.imported_source)
    .map((row) => ({
      id: row.id,
      importedQuoteId: row.imported_quote_id!,
      importedSource: row.imported_source!,
      amountCents: row.amount_cents,
      customerId: row.customer_id,
      title: row.title,
      status: row.status,
    }));
}

export async function loadImportedInvoices(
  admin: Admin,
  tenantId: string,
): Promise<ExistingImportedInvoice[]> {
  const rows = await loadPagedById<{
    id: string;
    imported_invoice_id: string | null;
    imported_source: string | null;
    amount_cents: number;
    amount_paid_cents: number;
    customer_id: string;
    title: string;
    due_date: string | null;
    status: string;
  }>((afterId) => {
    let query = admin
      .from('tenant_invoices')
      .select(
        'id, imported_invoice_id, imported_source, amount_cents, amount_paid_cents, customer_id, title, due_date, status',
      )
      .eq('tenant_id', tenantId)
      .not('imported_invoice_id', 'is', null)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  return rows
    .filter((row) => row.imported_invoice_id && row.imported_source)
    .map((row) => ({
      id: row.id,
      importedInvoiceId: row.imported_invoice_id!,
      importedSource: row.imported_source!,
      amountCents: row.amount_cents,
      amountPaidCents: row.amount_paid_cents,
      customerId: row.customer_id,
      title: row.title,
      dueDate: row.due_date,
      status: row.status,
    }));
}

export async function loadNativeQuotes(
  admin: Admin,
  tenantId: string,
): Promise<ExistingNativeQuote[]> {
  const rows = await loadPagedById<{
    id: string;
    customer_id: string;
    amount_cents: number | null;
    title: string;
    valid_until: string | null;
    imported_quote_id: string | null;
  }>((afterId) => {
    let query = admin
      .from('tenant_quotes')
      .select('id, customer_id, amount_cents, title, valid_until, imported_quote_id')
      .eq('tenant_id', tenantId)
      .is('imported_quote_id', null)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  return rows.map((row) => ({
    id: row.id,
    customerId: row.customer_id,
    amountCents: row.amount_cents,
    title: row.title,
    validUntil: row.valid_until,
  }));
}

export async function loadNativeInvoices(
  admin: Admin,
  tenantId: string,
): Promise<ExistingNativeInvoice[]> {
  const rows = await loadPagedById<{
    id: string;
    customer_id: string;
    amount_cents: number;
    title: string;
    due_date: string | null;
    imported_invoice_id: string | null;
  }>((afterId) => {
    let query = admin
      .from('tenant_invoices')
      .select('id, customer_id, amount_cents, title, due_date, imported_invoice_id')
      .eq('tenant_id', tenantId)
      .is('imported_invoice_id', null)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (afterId) query = query.gt('id', afterId);
    return query;
  });
  return rows.map((row) => ({
    id: row.id,
    customerId: row.customer_id,
    amountCents: row.amount_cents,
    title: row.title,
    dueDate: row.due_date,
  }));
}
