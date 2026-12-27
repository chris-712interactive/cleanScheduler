import type { SupabaseClient } from '@supabase/supabase-js';
import {
  propertyHasCoverageSubscription,
  recordCoverageCancellation,
} from '@/lib/billing/applySubscriptionCoverage';
import { notifyCustomerOfficeVisitCancelled } from '@/lib/email/officeVisitNotifications';
import { notifyCustomerSeriesOccurrenceSkipped } from '@/lib/email/recurringSeriesNotifications';
import type { McpActor } from '@/lib/mcp/access';
import {
  CLIENT_DELETE_REFUSED,
  INVOICE_DELETE_REFUSED,
  NOTE_DELETE_REFUSED,
  QUOTE_DELETE_REFUSED,
  parseDeleteVisit,
  parseRefusedDelete,
} from '@/lib/mcp/deleteWriteInput';
import { workspaceRow } from '@/lib/mcp/writeInput';
import { claimWrite, finishClaim, releaseClaim, type WriteOutcome } from '@/lib/mcp/writes';
import { recordRecurringOccurrenceSkip } from '@/lib/schedule/recurringOccurrenceSkips';
import { canManageScheduledVisit } from '@/lib/schedule/visitFieldWork';
import type { Database } from '@/lib/supabase/database.types';

type Db = SupabaseClient<Database>;

async function refuseDelete(args: Record<string, unknown>, reason: string): Promise<WriteOutcome> {
  const parsed = parseRefusedDelete(args, reason);
  return { ok: false, error: parsed.error };
}

export async function deleteClient(
  _admin: Db,
  _actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  return refuseDelete(args, CLIENT_DELETE_REFUSED);
}

export async function deleteQuote(
  _admin: Db,
  _actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  return refuseDelete(args, QUOTE_DELETE_REFUSED);
}

export async function deleteNote(
  _admin: Db,
  _actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  return refuseDelete(args, NOTE_DELETE_REFUSED);
}

export async function deleteInvoice(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const parsed = parseRefusedDelete(args, INVOICE_DELETE_REFUSED);
  if (parsed.error !== INVOICE_DELETE_REFUSED) return { ok: false, error: parsed.error };
  const invoiceId = typeof args.invoice_id === 'string' ? args.invoice_id : '';
  if (invoiceId) {
    const { data, error } = await admin
      .from('tenant_invoices')
      .select('id, tenant_id, status')
      .eq('id', invoiceId)
      .eq('tenant_id', actor.tenantId)
      .maybeSingle();
    if (error) throw error;
    const invoice = workspaceRow(actor, data);
    if (!invoice) return { ok: false, error: 'That invoice was not found in this workspace.' };
    if (invoice.status === 'paid') {
      return { ok: false, error: 'A paid invoice cannot be deleted.' };
    }
  }
  return { ok: false, error: INVOICE_DELETE_REFUSED };
}

/**
 * Delete one visit the same way the schedule does: owners and admins only,
 * coverage party when the property has included cleans, series skip, then the
 * customer cancel or skip email.
 */
export async function deleteVisit(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseDeleteVisit(args);
  if ('error' in input) return { ok: false, error: input.error };
  if (!canManageScheduledVisit(actor.role, actor.permissions)) {
    return { ok: false, error: 'Only owners and admins can delete a visit.' };
  }
  const claim = await claimWrite(admin, actor, 'delete_visit', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('tenant_scheduled_visits')
    .select('id, tenant_id, title, recurring_rule_id, starts_at, ends_at, customer_id, property_id')
    .eq('id', input.visitId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const visit = workspaceRow(actor, data);
  if (!visit) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That visit was not found in this workspace.' };
  }
  const needsParty = await propertyHasCoverageSubscription(
    admin,
    actor.tenantId,
    visit.customer_id,
    visit.property_id,
  );
  if (needsParty && !input.coverageParty) {
    await releaseClaim(admin, actor, claim);
    return { error: 'Choose whether the company or the customer cancelled this visit.', ok: false };
  }
  if (input.coverageParty) {
    await recordCoverageCancellation(admin, {
      tenantId: actor.tenantId,
      visitId: visit.id,
      party: input.coverageParty,
    });
  }
  if (visit.recurring_rule_id) {
    await recordRecurringOccurrenceSkip(admin, {
      recurringRuleId: visit.recurring_rule_id,
      startsAt: visit.starts_at,
      visitId: visit.id,
    });
  }
  const deleted = await admin
    .from('tenant_scheduled_visits')
    .delete()
    .eq('id', visit.id)
    .eq('tenant_id', actor.tenantId)
    .select('id, tenant_id')
    .maybeSingle();
  if (deleted.error || !workspaceRow(actor, deleted.data)) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not delete that visit.' };
  }
  try {
    if (visit.recurring_rule_id) {
      await notifyCustomerSeriesOccurrenceSkipped(admin, {
        tenantId: actor.tenantId,
        customerId: visit.customer_id,
        ruleId: visit.recurring_rule_id,
        visitId: visit.id,
        title: visit.title,
        startsAt: visit.starts_at,
        endsAt: visit.ends_at,
      });
    } else {
      await notifyCustomerOfficeVisitCancelled(admin, {
        tenantId: actor.tenantId,
        customerId: visit.customer_id,
        visitId: visit.id,
        title: visit.title,
        startsAt: visit.starts_at,
        endsAt: visit.ends_at,
      });
    }
  } catch {
    // The office delete still succeeds when the cancel email throws.
  }
  const body = { visit_id: visit.id, deleted: true };
  await finishClaim(admin, actor, claim, 'delete_visit', input.idempotencyKey, body, visit.id);
  return { ok: true, body };
}
