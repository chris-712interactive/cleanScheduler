import type { SupabaseClient } from '@supabase/supabase-js';
import { recordTenantPaymentEvent } from '@/lib/audit/recordTenantPaymentEvent';
import { openCoverageGrantForInvoice } from '@/lib/billing/applySubscriptionCoverage';
import { inferInvoicePropertyId } from '@/lib/billing/invoiceProperty';
import { afterInvoicePaymentRecorded } from '@/lib/integrations/emitInvoiceWebhook';
import type { McpActor } from '@/lib/mcp/access';
import {
  parseCreateInvoice,
  parseRecordPayment,
  parseUpdateInvoice,
  type CreateInvoiceInput,
} from '@/lib/mcp/billingWriteInput';
import { workspaceRow } from '@/lib/mcp/writeInput';
import { claimWrite, finishClaim, releaseClaim, type WriteOutcome } from '@/lib/mcp/writes';
import type { Database } from '@/lib/supabase/database.types';

type Db = SupabaseClient<Database>;

async function customerInWorkspace(
  admin: Db,
  actor: McpActor,
  customerId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from('customers')
    .select('id, tenant_id')
    .eq('id', customerId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(workspaceRow(actor, data));
}

async function resolveInvoiceProperty(
  admin: Db,
  actor: McpActor,
  input: CreateInvoiceInput,
): Promise<{ propertyId: string | null } | { error: string }> {
  if (input.propertyId) {
    const { data, error } = await admin
      .from('tenant_customer_properties')
      .select('id, tenant_id, customer_id')
      .eq('id', input.propertyId)
      .eq('tenant_id', actor.tenantId)
      .eq('customer_id', input.customerId)
      .maybeSingle();
    if (error) throw error;
    if (!workspaceRow(actor, data) || data?.customer_id !== input.customerId) {
      return { error: 'That service location was not found in this workspace.' };
    }
    return { propertyId: data.id };
  }
  const inferred = await inferInvoicePropertyId(admin, {
    tenantId: actor.tenantId,
    customerId: input.customerId,
    quoteId: input.quoteId,
  });
  const { data: properties, error } = await admin
    .from('tenant_customer_properties')
    .select('id, tenant_id')
    .eq('tenant_id', actor.tenantId)
    .eq('customer_id', input.customerId)
    .limit(2);
  if (error) throw error;
  const owned = (properties ?? []).filter((row) => row.tenant_id === actor.tenantId);
  if (owned.length > 0 && !inferred) {
    return { error: 'Choose a service location for that client.' };
  }
  return { propertyId: inferred };
}

export async function createInvoice(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseCreateInvoice(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'create_invoice', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  if (!(await customerInWorkspace(admin, actor, input.customerId))) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That client was not found in this workspace.' };
  }
  if (input.quoteId) {
    const { data: quote, error: quoteError } = await admin
      .from('tenant_quotes')
      .select('id, tenant_id, customer_id')
      .eq('id', input.quoteId)
      .eq('tenant_id', actor.tenantId)
      .eq('customer_id', input.customerId)
      .maybeSingle();
    if (quoteError) throw quoteError;
    if (!workspaceRow(actor, quote) || quote?.customer_id !== input.customerId) {
      await releaseClaim(admin, actor, claim);
      return { ok: false, error: 'That quote was not found in this workspace.' };
    }
  }
  const property = await resolveInvoiceProperty(admin, actor, input);
  if ('error' in property) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: property.error };
  }
  const inserted = await admin
    .from('tenant_invoices')
    .insert({
      tenant_id: actor.tenantId,
      customer_id: input.customerId,
      property_id: property.propertyId,
      quote_id: input.quoteId,
      title: input.title,
      status: 'draft',
      amount_cents: input.amountCents,
      amount_paid_cents: 0,
      due_date: input.dueDate,
      notes: input.notes,
    })
    .select('id, tenant_id, status')
    .maybeSingle();
  const saved = workspaceRow(actor, inserted.data);
  if (inserted.error || !saved || saved.status !== 'draft') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not save that draft invoice.' };
  }
  const body = {
    invoice_id: saved.id,
    status: 'draft' as const,
    amount_cents: input.amountCents,
  };
  await finishClaim(admin, actor, claim, 'create_invoice', input.idempotencyKey, body, saved.id);
  return { ok: true, body };
}

export async function updateInvoice(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseUpdateInvoice(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'update_invoice', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, status')
    .eq('id', input.invoiceId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const invoice = workspaceRow(actor, data);
  if (!invoice) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That invoice was not found in this workspace.' };
  }
  if (invoice.status !== 'draft') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Only a draft invoice can be updated here.' };
  }
  const patch: { title?: string; notes?: string | null; due_date?: string } = {};
  if (input.title) patch.title = input.title;
  if (input.notes) patch.notes = input.notes;
  if (input.dueDate) patch.due_date = input.dueDate;
  const updated = await admin
    .from('tenant_invoices')
    .update(patch)
    .eq('id', invoice.id)
    .eq('tenant_id', actor.tenantId)
    .eq('status', 'draft')
    .select('id, tenant_id, status')
    .maybeSingle();
  const saved = workspaceRow(actor, updated.data);
  if (updated.error || !saved || saved.status !== 'draft') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not update that invoice.' };
  }
  const body = { invoice_id: invoice.id, status: 'draft' as const, updated: true };
  await finishClaim(admin, actor, claim, 'update_invoice', input.idempotencyKey, body, invoice.id);
  return { ok: true, body };
}

export async function recordPayment(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseRecordPayment(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(admin, actor, 'record_payment', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, status, amount_cents, amount_paid_cents')
    .eq('id', input.invoiceId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const invoice = workspaceRow(actor, data);
  if (!invoice) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That invoice was not found in this workspace.' };
  }
  if (invoice.status !== 'open') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Only an open invoice can take a recorded payment.' };
  }
  const remaining = invoice.amount_cents - invoice.amount_paid_cents;
  if (remaining <= 0) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That invoice has no remaining balance.' };
  }
  const payAmount = Math.min(input.amountCents, remaining);
  const inserted = await admin
    .from('tenant_invoice_payments')
    .insert({
      tenant_id: actor.tenantId,
      invoice_id: invoice.id,
      amount_cents: payAmount,
      method: input.method,
      notes: input.notes,
      check_number: input.checkNumber,
      zelle_confirmation: input.zelleConfirmation,
      recorded_via: 'manual',
    })
    .select('id, tenant_id')
    .maybeSingle();
  const payment = workspaceRow(actor, inserted.data);
  if (inserted.error || !payment) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not record that payment.' };
  }
  await recordTenantPaymentEvent(admin, {
    tenantId: actor.tenantId,
    paymentId: payment.id,
    invoiceId: invoice.id,
    actorUserId: actor.userId,
    action: 'payment.recorded',
    detail: `${input.method} payment recorded (${(payAmount / 100).toFixed(2)} USD)`,
  });
  await afterInvoicePaymentRecorded(admin, {
    tenantId: actor.tenantId,
    invoiceId: invoice.id,
  });
  await openCoverageGrantForInvoice(admin, {
    tenantId: actor.tenantId,
    tenantInvoiceId: invoice.id,
    manual: true,
  });
  const { data: refreshed, error: refreshError } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, status, amount_cents, amount_paid_cents')
    .eq('id', invoice.id)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (refreshError) throw refreshError;
  const savedInvoice = workspaceRow(actor, refreshed);
  const body = {
    payment_id: payment.id,
    invoice_id: invoice.id,
    amount_cents: payAmount,
    method: input.method,
    invoice_status: savedInvoice?.status ?? invoice.status,
  };
  await finishClaim(admin, actor, claim, 'record_payment', input.idempotencyKey, body, payment.id);
  return { ok: true, body };
}
