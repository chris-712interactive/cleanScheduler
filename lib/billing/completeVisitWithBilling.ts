import type { SupabaseClient } from '@supabase/supabase-js';
import type { TenantRole } from '@/lib/auth/types';
import type { Database } from '@/lib/supabase/database.types';
import {
  FIELD_EMPLOYEE_NO_PRICE_MESSAGE,
  OFFICE_NO_PRICE_MESSAGE,
  positiveAmountCents,
  resolveVisitExpectedAmountCents,
} from '@/lib/billing/resolveVisitExpectedAmount';
import { sendTenantInvoiceEmailForInvoice } from '@/lib/billing/sendTenantInvoiceEmail';
import { afterInvoicePaymentRecorded } from '@/lib/integrations/emitInvoiceWebhook';
import { recordTenantPaymentEvent } from '@/lib/audit/recordTenantPaymentEvent';
import { inferInvoicePropertyId } from '@/lib/billing/invoiceProperty';
import { claimVisitCoverage } from '@/lib/billing/applySubscriptionCoverage';
import { isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import type { InvoiceCompletionLineItem } from '@/lib/visits/visitExtraServices';
import {
  completionPaymentNotes,
  parseCompletionPaymentAmountCents,
  parseCompletionPaymentMethod,
  parseCompletionPaymentReference,
  type CompletionPaymentMethod,
} from '@/lib/visits/visitCompletionPayment';

type AdminClient = SupabaseClient<Database>;
type PaymentMethod = Database['public']['Enums']['tenant_payment_method'];

export interface CompleteVisitBillingInput {
  paymentCollected: boolean;
  collectedMethod?: CompletionPaymentMethod;
  checkNumber?: string;
  paymentReference?: string;
  amountDollars: string;
  addonCents?: number | null;
  billedAmountCents?: number | null;
  lineItems?: InvoiceCompletionLineItem[];
}

export type VisitCompletionBillingResult = {
  invoiceId: string | null;
  addonInvoiceId: string | null;
  emailed: boolean;
  amountCents: number | null;
  collectedAmountCents: number | null;
  coverageStatus: 'covered' | 'waiting' | 'makeup' | null;
  coverageGrantId: string | null;
  coverageMakeupId: string | null;
};

/** @deprecated Use resolveVisitExpectedAmountCents — kept for callers loading quote only. */
export async function resolveVisitBillingAmountCents(
  admin: AdminClient,
  quoteId: string | null,
): Promise<number | null> {
  if (!quoteId) return null;
  const { data: quote } = await admin
    .from('tenant_quotes')
    .select('amount_cents')
    .eq('id', quoteId)
    .maybeSingle();
  return positiveAmountCents(quote?.amount_cents);
}

function resolveCompletionAmountCents(expectedAmountCents: number | null): number | null {
  if (expectedAmountCents != null && expectedAmountCents > 0) return expectedAmountCents;
  return null;
}

async function createVisitInvoice(
  admin: AdminClient,
  params: {
    tenantId: string;
    customerId: string;
    visitId: string;
    quoteId: string | null;
    title: string;
    amountCents: number;
    lineItems?: InvoiceCompletionLineItem[];
  },
): Promise<{ invoiceId: string } | { error: string }> {
  const propertyId = await inferInvoicePropertyId(admin, {
    tenantId: params.tenantId,
    customerId: params.customerId,
    visitId: params.visitId,
  });

  const insert = {
    tenant_id: params.tenantId,
    customer_id: params.customerId,
    visit_id: params.visitId,
    quote_id: params.quoteId,
    property_id: propertyId,
    title: params.title,
    status: 'open' as const,
    amount_cents: params.amountCents,
    amount_paid_cents: 0,
    line_items: params.lineItems ?? null,
  };

  const first = await admin.from('tenant_invoices').insert(insert).select('id').single();
  if (!first.error && first.data) {
    return { invoiceId: first.data.id };
  }
  if (first.error && isMissingColumnError(first.error, 'line_items')) {
    const { line_items: _lineItems, ...withoutLines } = insert;
    void _lineItems;
    const retry = await admin.from('tenant_invoices').insert(withoutLines).select('id').single();
    if (retry.error || !retry.data) {
      return { error: retry.error?.message ?? 'Could not create invoice.' };
    }
    return { invoiceId: retry.data.id };
  }
  return { error: first.error?.message ?? 'Could not create invoice.' };
}

export async function applyVisitCompletionBilling(
  admin: AdminClient,
  params: {
    tenantId: string;
    tenantSlug: string;
    visitId: string;
    customerId: string;
    quoteId: string | null;
    expectedAmountCents: number | null;
    visitTitle: string;
    actorRole: TenantRole;
    actorUserId?: string | null;
    billing: CompleteVisitBillingInput;
  },
): Promise<VisitCompletionBillingResult | { error: string }> {
  const claimed = await claimVisitCoverage(admin, {
    tenantId: params.tenantId,
    visitId: params.visitId,
  });

  if (claimed.kind === 'already') {
    return { error: 'This visit is already billed.' };
  }

  if (claimed.kind === 'included') {
    const addonCents = params.billing.addonCents ?? null;
    if (addonCents != null && addonCents > 0) {
      const created = await createVisitInvoice(admin, {
        tenantId: params.tenantId,
        customerId: params.customerId,
        visitId: params.visitId,
        quoteId: params.quoteId,
        title: `${params.visitTitle.trim() || 'Service visit'} — extra work`,
        amountCents: addonCents,
      });
      if ('error' in created) return created;
      await sendTenantInvoiceEmailForInvoice(admin, {
        tenantId: params.tenantId,
        tenantSlug: params.tenantSlug,
        invoiceId: created.invoiceId,
      });
      return {
        invoiceId: null,
        addonInvoiceId: created.invoiceId,
        emailed: true,
        amountCents: addonCents,
        collectedAmountCents: null,
        coverageStatus: claimed.coverageStatus,
        coverageGrantId: claimed.coverageGrantId,
        coverageMakeupId: claimed.coverageMakeupId,
      };
    }
    return {
      invoiceId: null,
      addonInvoiceId: null,
      emailed: false,
      amountCents: null,
      collectedAmountCents: null,
      coverageStatus: claimed.coverageStatus,
      coverageGrantId: claimed.coverageGrantId,
      coverageMakeupId: claimed.coverageMakeupId,
    };
  }

  const expectedAmountCents =
    params.billing.billedAmountCents ??
    claimed.amountCents ??
    (await resolveVisitExpectedAmountCents(admin, {
      tenantId: params.tenantId,
      expectedAmountCents: params.expectedAmountCents,
      quoteId: params.quoteId,
    }));

  if (expectedAmountCents == null) {
    return {
      error: isFieldEmployeeRole(params.actorRole)
        ? FIELD_EMPLOYEE_NO_PRICE_MESSAGE
        : OFFICE_NO_PRICE_MESSAGE,
    };
  }

  const amountCents = resolveCompletionAmountCents(expectedAmountCents);

  if (amountCents == null || amountCents <= 0) {
    return {
      error: isFieldEmployeeRole(params.actorRole)
        ? FIELD_EMPLOYEE_NO_PRICE_MESSAGE
        : OFFICE_NO_PRICE_MESSAGE,
    };
  }

  const invoiceTitle = params.visitTitle.trim() || 'Service visit';

  if (params.billing.paymentCollected) {
    const method = params.billing.collectedMethod
      ? parseCompletionPaymentMethod(params.billing.collectedMethod)
      : null;
    if (!method) {
      return { error: 'Select how the customer paid.' };
    }
    const referenceRaw =
      params.billing.paymentReference?.trim() || params.billing.checkNumber?.trim() || '';
    const parsedReference = parseCompletionPaymentReference(referenceRaw, method);
    if ('error' in parsedReference) return parsedReference;

    const amountRaw = params.billing.amountDollars.trim();
    const parsedAmount = amountRaw
      ? parseCompletionPaymentAmountCents(amountRaw, amountCents)
      : { cents: amountCents };
    if ('error' in parsedAmount) return parsedAmount;

    const created = await createVisitInvoice(admin, {
      tenantId: params.tenantId,
      customerId: params.customerId,
      visitId: params.visitId,
      quoteId: params.quoteId,
      title: invoiceTitle,
      amountCents,
      lineItems: params.billing.lineItems,
    });
    if ('error' in created) return created;

    const reference = parsedReference.reference;
    const notes = completionPaymentNotes(method, reference);

    const now = new Date().toISOString();
    const { data: paymentRow, error: payErr } = await admin
      .from('tenant_invoice_payments')
      .insert({
        tenant_id: params.tenantId,
        invoice_id: created.invoiceId,
        amount_cents: parsedAmount.cents,
        method: method as PaymentMethod,
        notes,
        check_number: method === 'check' ? reference : null,
        zelle_confirmation: method === 'zelle' ? reference : null,
        received_at: now,
        received_by_user_id: params.actorUserId ?? null,
      })
      .select('id')
      .single();

    if (payErr || !paymentRow) {
      return { error: payErr?.message ?? 'Could not record payment.' };
    }

    await recordTenantPaymentEvent(admin, {
      tenantId: params.tenantId,
      paymentId: paymentRow.id,
      invoiceId: created.invoiceId,
      actorUserId: params.actorUserId ?? null,
      action: 'payment.received',
      detail: `${method} collected in the field`,
    });

    await afterInvoicePaymentRecorded(admin, {
      tenantId: params.tenantId,
      invoiceId: created.invoiceId,
    });

    return {
      invoiceId: created.invoiceId,
      addonInvoiceId: null,
      emailed: false,
      amountCents,
      collectedAmountCents: parsedAmount.cents,
      coverageStatus: null,
      coverageGrantId: null,
      coverageMakeupId: null,
    };
  }

  const created = await createVisitInvoice(admin, {
    tenantId: params.tenantId,
    customerId: params.customerId,
    visitId: params.visitId,
    quoteId: params.quoteId,
    title: invoiceTitle,
    amountCents,
    lineItems: params.billing.lineItems,
  });
  if ('error' in created) return created;

  const sent = await sendTenantInvoiceEmailForInvoice(admin, {
    tenantId: params.tenantId,
    tenantSlug: params.tenantSlug,
    invoiceId: created.invoiceId,
  });

  if (!sent.ok) {
    return { error: sent.error };
  }

  return {
    invoiceId: created.invoiceId,
    addonInvoiceId: null,
    emailed: true,
    amountCents,
    collectedAmountCents: null,
    coverageStatus: null,
    coverageGrantId: null,
    coverageMakeupId: null,
  };
}
