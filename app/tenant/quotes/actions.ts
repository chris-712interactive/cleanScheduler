'use server';

import { revalidatePath } from 'next/cache';
import { invalidateCustomerQuoteBadge } from '@/lib/portal/invalidatePortalCache';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import type { Database, Json } from '@/lib/supabase/database.types';
import {
  parseQuoteLineItemsFromForm,
  type ParsedQuoteLineItem,
} from '@/lib/tenant/quoteLineItemsForm';
import {
  parseDiscountDollarsToCents,
  parseDiscountPercentToBps,
  parsePercentStringToBps,
  parseQuoteDiscountKind,
  parseQuoteTaxMode,
} from '@/lib/tenant/quoteHeaderPricingForm';
import {
  createTenantCustomerInlineForQuote,
  createTenantPropertyInlineForQuote,
} from '@/lib/tenant/createTenantCustomerInline';
import { enrichParsedQuoteLines } from '@/lib/tenant/enrichQuoteLineItems';
import {
  ENTRY_CODE_NOTICE,
  LOCATION_FACT_NOTICE,
  QUOTE_FOLLOW_UP_NOTICE,
  QUOTE_CONSULTATION_DRAFT_NOTICE,
  QUOTE_IN_FLIGHT_NOTICE,
  QUOTE_NOTIFY_NOTICE,
  inlinePropertyDeferringLocationFacts,
  parseCustomerPropertyKind,
  parseQuoteWizardStructuredFromForm,
  quoteLocationFactPatch,
  type QuotePropertySnapshot,
} from '@/lib/tenant/quoteStructuredFields';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { loadTenantSegmentCapabilities } from '@/lib/tenant/loadTenantServiceSegment';
import {
  defaultPropertyKind,
  planQuoteLocationKind,
  propertyKindWriteError,
  savedQuoteJobType,
  type SegmentCapabilities,
} from '@/lib/tenant/serviceSegment';
import { assertCustomerEligibleForQuoteSend } from '@/lib/tenant/customerConsultation';
import {
  findMatchingCustomerProperty,
  findTenantCustomerByEmail,
} from '@/lib/tenant/matchTenantCustomerByEmail';
import { sendQuoteNotificationEmail } from '@/lib/tenant/quoteNotifications';
import { ensureCustomerPortalInvite } from '@/lib/tenant/customerPortalInvite';
import { sendQuoteNotificationSms } from '@/lib/sms/quoteNotificationSms';
import { ensureAutoScheduledVisitForAcceptedQuote } from '@/lib/tenant/quoteAutoSchedule';
import { autoScheduleSkippedMessage } from '@/lib/tenant/quoteAutoScheduleReasons';
import { loadTenantOperationalSettings } from '@/lib/tenant/loadTenantOperationalSettings';
import { applyQuoteAcceptanceFollowUp } from '@/lib/tenant/quoteAcceptanceFollowUp';
import { finalizeQuotePromotionsOnAccept } from '@/lib/promotions/quotePromotions';
import { OFFICE_QUOTE_ACCEPTANCE_AGENT } from '@/lib/tenant/officeQuoteAcceptance';
import { isTenantAutoScheduleEnabled } from '@/lib/tenant/operationalSettings';
import { emitQuoteWebhookEvent } from '@/lib/integrations/emitQuoteWebhook';
import { parseRequiredCrewSize } from '@/lib/schedule/crewSize';
import {
  channelSendTimeoutMs,
  FOLLOW_UP_KEYS,
  followUpWriteAllowed,
  hasUnsettledFollowUp,
  initialFollowUps,
  isStalePending,
  isUnknownExpired,
  quoteChannelLeaseHeld,
  readFollowUpRecord,
  readFollowUps,
  releaseQuoteChannelLease,
  retryableFollowUpSteps,
  tryAcquireQuoteChannelLease,
  type FollowUpState,
  type QuoteCreateFollowUpRecord,
  type QuoteCreateFollowUps,
} from '@/lib/tenant/quoteCreateIdempotency';
import {
  claimQuoteChannelSend,
  markQuoteChannelUnknown,
  settleQuoteChannelSend,
  type QuoteChannel,
} from '@/lib/tenant/quoteChannelSendLease';
import { savePropertyAccessCodes } from '@/lib/security/propertyAccessCodeCrypto';
import { parsePropertyAccessCodesFromForm } from '@/lib/tenant/propertyAccessCodes';
import { loadQuoteEditSnapshot } from '@/lib/tenant/loadQuoteEditSnapshot';
import type { QuoteEditSnapshot } from '@/lib/tenant/loadQuoteEditSnapshot';
import {
  computeQuotePricingWithPromotions,
  saveQuotePromotionSideEffects,
} from '@/lib/promotions/saveQuotePromotions';
import {
  applyQuotePipelineStageOnly,
  applyQuoteStatusAndStage,
  isAcceptedSystemStage,
  loadTenantQuotePipelineStages,
  quoteStageMoveWrites,
  resolvePipelineStageIdForStatus,
} from '@/lib/tenant/quotePipelineStages';
import {
  assertPermission,
  permissionDeniedMessage,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { notifyQuoteSent, QUOTE_NOTIFY_FAILED_MESSAGE } from '@/lib/tenant/quoteNotifySent';
import { resendQuoteDelivery } from '@/lib/tenant/quoteResendDelivery';
import {
  quoteResendDeniedMessage,
  quoteSendDraftDeniedMessage,
} from '@/lib/tenant/quoteSendEligibility';
import {
  pendingQuoteEditCreatesVersion,
  pendingQuoteRevisionNotifyNotice,
  supersededQuoteEditDenied,
} from '@/lib/tenant/pendingQuoteRevision';
import {
  deleteQuoteRevision,
  insertPendingQuoteRevision,
  markQuoteSuperseded,
} from '@/lib/tenant/revisePendingQuote';

export interface QuoteFormState {
  error?: string;
  success?: boolean;
  /** Set after create — client navigates when present (avoids redirect prefetch race). */
  quoteId?: string;
  quoteSnapshot?: QuoteEditSnapshot;
  /** Deep link when consultation gate blocks send. */
  schedulePath?: string;
  /**
   * Comma-separated notice codes after the quote row exists.
   * The quote page maps these to fixed copy. Never put secret or code values here.
   */
  warning?: string;
}

export type MoveQuoteStatusResult =
  { ok: true; notifyFailed?: boolean } | { ok: false; error: string; schedulePath?: string };

const QUOTE_STATUSES = new Set<Database['public']['Enums']['quote_status']>([
  'draft',
  'sent',
  'accepted',
  'declined',
  'expired',
]);

export async function moveTenantQuoteStatus(
  tenantSlug: string,
  quoteId: string,
  nextStatus: Database['public']['Enums']['quote_status'],
): Promise<MoveQuoteStatusResult> {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug || !quoteId) {
    return { ok: false, error: 'Missing workspace or quote.' };
  }

  if (!QUOTE_STATUSES.has(nextStatus)) {
    return { ok: false, error: 'Invalid status.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${quoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return {
      ok: false,
      error: permissionDeniedMessage(error) ?? 'You cannot change quote status.',
    };
  }

  const { data: existing, error: fetchError } = await admin
    .from('tenant_quotes')
    .select('id, status, is_locked, customer_id, property_id, superseded_by_quote_id')
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fetchError || !existing) {
    return { ok: false, error: 'Quote not found in this workspace.' };
  }

  const supersededDenied = supersededQuoteEditDenied(existing.superseded_by_quote_id);
  if (supersededDenied) {
    return { ok: false, error: supersededDenied };
  }

  if (existing.status === 'expired') {
    return {
      ok: false,
      error:
        'This quote has expired and cannot be changed. Create a new version from the quote thread if needed.',
    };
  }

  if (existing.is_locked) {
    return {
      ok: false,
      error:
        'This quote was accepted and is frozen. Open it and use “Create new version” to change terms, or leave the status as-is.',
    };
  }

  if (existing.status === nextStatus) {
    return { ok: true };
  }

  if (nextStatus === 'accepted') {
    return {
      ok: false,
      error:
        'Quotes can only be marked accepted from the customer portal after the customer signs. Share the quote as Sent and ask them to accept there.',
    };
  }

  if (nextStatus === 'sent' && existing.customer_id) {
    const consultationGate = await assertCustomerEligibleForQuoteSend(
      admin,
      membership.tenantId,
      existing.customer_id as string,
      existing.property_id,
    );
    if (!consultationGate.ok) {
      return {
        ok: false,
        error: consultationGate.error,
        schedulePath: consultationGate.schedulePath,
      };
    }
  }

  const upd = await applyQuoteStatusAndStage(admin, membership.tenantId, quoteId, nextStatus);

  if (upd.error) {
    return { ok: false, error: upd.error };
  }

  let notifyFailed = false;
  if (nextStatus === 'sent' && existing.status !== 'sent') {
    const { data: qrow } = await admin
      .from('tenant_quotes')
      .select('title, customer_id')
      .eq('id', quoteId)
      .maybeSingle();
    if (qrow?.customer_id) {
      const notified = await notifyQuoteSent(admin, {
        tenantId: membership.tenantId,
        quoteId,
        quoteTitle: (qrow.title as string) ?? 'Quote',
        customerId: qrow.customer_id as string,
      });
      notifyFailed = !notified.ok;
    }
  }

  revalidatePath('/tenant/quotes', 'page');
  revalidatePath(`/tenant/quotes/${quoteId}`, 'page');
  if (existing.status === 'sent' || nextStatus === 'sent') {
    const customerId = existing.customer_id as string | undefined;
    if (customerId) invalidateCustomerQuoteBadge(customerId);
  }
  return notifyFailed ? { ok: true, notifyFailed: true } : { ok: true };
}

/** Owner or admin records that the customer agreed, for example by phone. */
export async function markQuoteAcceptedByOffice(
  tenantSlug: string,
  quoteId: string,
): Promise<MoveQuoteStatusResult> {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug || !quoteId) {
    return { ok: false, error: 'Missing workspace or quote.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${quoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return {
      ok: false,
      error: permissionDeniedMessage(error) ?? 'You cannot accept this quote.',
    };
  }

  const { data: quote, error: fetchError } = await admin
    .from('tenant_quotes')
    .select(
      'id, status, is_locked, customer_id, title, amount_cents, currency, superseded_by_quote_id',
    )
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fetchError || !quote) {
    return { ok: false, error: 'Quote not found in this workspace.' };
  }
  if (quote.superseded_by_quote_id) {
    return { ok: false, error: 'This quote was replaced by a newer version.' };
  }
  if (quote.status === 'accepted') return { ok: true };
  if (quote.status !== 'sent') {
    return {
      ok: false,
      error: 'Only a sent quote can be marked accepted on the customer’s behalf.',
    };
  }
  if (!quote.customer_id) {
    return { ok: false, error: 'Add a customer before marking this quote accepted.' };
  }

  const auth = await getAuthContext();
  const officeName = auth?.user.email?.trim() || 'Office';
  const { error: signError } = await admin.from('tenant_quote_acceptance_e_signatures').insert({
    quote_id: quoteId,
    signer_auth_user_id: auth?.user.id ?? null,
    signature_kind: 'typed_name',
    typed_full_name: `Accepted by the office on the customer's behalf (${officeName})`,
    user_agent: OFFICE_QUOTE_ACCEPTANCE_AGENT,
  });
  if (signError && signError.code !== '23505') {
    return { ok: false, error: 'Could not record the office acceptance. Try again.' };
  }

  const upd = await applyQuoteStatusAndStage(admin, membership.tenantId, quoteId, 'accepted');
  if (upd.error) {
    return { ok: false, error: 'Could not mark this quote accepted. Try again.' };
  }

  await finalizeQuotePromotionsOnAccept(admin, {
    tenantId: membership.tenantId,
    quoteId,
    customerId: quote.customer_id,
  });
  const ops = await loadTenantOperationalSettings(admin, membership.tenantId);
  await applyQuoteAcceptanceFollowUp(admin, {
    tenantId: membership.tenantId,
    quoteId,
    customerId: quote.customer_id,
    quoteTitle: quote.title ?? 'Quote',
    amountCents: quote.amount_cents,
    currency: quote.currency ?? 'usd',
    ops,
  });
  await sendQuoteNotificationEmail(admin, 'quote_accepted', {
    tenantId: membership.tenantId,
    quoteId,
    quoteTitle: quote.title ?? 'Quote',
    customerId: quote.customer_id,
  });
  await sendQuoteNotificationSms(admin, 'quote_accepted', {
    tenantId: membership.tenantId,
    quoteId,
    quoteTitle: quote.title ?? 'Quote',
    customerId: quote.customer_id,
  });
  await emitQuoteWebhookEvent(admin, 'quote.accepted', {
    tenantId: membership.tenantId,
    quoteId,
    quoteTitle: quote.title ?? 'Quote',
    customerId: quote.customer_id,
    status: 'accepted',
  });

  revalidatePath('/tenant/quotes', 'page');
  revalidatePath(`/tenant/quotes/${quoteId}`, 'page');
  revalidatePath('/tenant/schedule', 'page');
  invalidateCustomerQuoteBadge(quote.customer_id);
  return { ok: true };
}

export async function sendDraftTenantQuote(
  tenantSlug: string,
  quoteId: string,
): Promise<MoveQuoteStatusResult> {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug || !quoteId) {
    return { ok: false, error: 'Missing workspace or quote.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${quoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return {
      ok: false,
      error: permissionDeniedMessage(error) ?? 'You cannot send this quote.',
    };
  }

  const { data: existing, error: fetchError } = await admin
    .from('tenant_quotes')
    .select('id, status, is_locked, customer_id, property_id, title, superseded_by_quote_id')
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fetchError || !existing) {
    return { ok: false, error: 'Quote not found in this workspace.' };
  }

  const denied = quoteSendDraftDeniedMessage({
    status: existing.status,
    isLocked: Boolean(existing.is_locked),
    supersededByQuoteId: existing.superseded_by_quote_id,
  });
  if (denied) return { ok: false, error: denied };

  if (!existing.customer_id) {
    return { ok: false, error: 'A customer is required before sending this quote.' };
  }

  const moved = await moveTenantQuoteStatus(slug, quoteId, 'sent');
  if (!moved.ok) return moved;
  if (moved.notifyFailed) {
    return { ok: false, error: QUOTE_NOTIFY_FAILED_MESSAGE };
  }
  return { ok: true };
}

export async function resendTenantQuote(
  tenantSlug: string,
  quoteId: string,
): Promise<MoveQuoteStatusResult> {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug || !quoteId) {
    return { ok: false, error: 'Missing workspace or quote.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${quoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return {
      ok: false,
      error: permissionDeniedMessage(error) ?? 'You cannot resend this quote.',
    };
  }

  const { data: existing, error: fetchError } = await admin
    .from('tenant_quotes')
    .select('id, status, is_locked, customer_id, title, version_number, superseded_by_quote_id')
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fetchError || !existing) {
    return { ok: false, error: 'Quote not found in this workspace.' };
  }

  const denied = quoteResendDeniedMessage({
    status: existing.status,
    isLocked: Boolean(existing.is_locked),
    supersededByQuoteId: existing.superseded_by_quote_id,
  });
  if (denied) return { ok: false, error: denied };

  if (!existing.customer_id) {
    return { ok: false, error: 'A customer is required before resending this quote.' };
  }

  const versionBefore = existing.version_number;
  const delivered = await resendQuoteDelivery(admin, {
    tenantId: membership.tenantId,
    quoteId,
    quoteTitle: (existing.title as string) ?? 'Quote',
    customerId: existing.customer_id as string,
  });
  if (!delivered.ok) return delivered;

  const { data: after } = await admin
    .from('tenant_quotes')
    .select('version_number, status')
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (after && after.version_number !== versionBefore) {
    return {
      ok: false,
      error: 'The quote was resent, but the version number changed unexpectedly.',
    };
  }

  revalidatePath('/tenant/quotes', 'page');
  revalidatePath(`/tenant/quotes/${quoteId}`, 'page');
  invalidateCustomerQuoteBadge(existing.customer_id as string);
  return { ok: true };
}

export async function moveTenantQuoteToStage(
  tenantSlug: string,
  quoteId: string,
  stageId: string,
): Promise<MoveQuoteStatusResult> {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug || !quoteId || !stageId) {
    return { ok: false, error: 'Missing workspace, quote, or stage.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${quoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return {
      ok: false,
      error: permissionDeniedMessage(error) ?? 'You cannot move this quote.',
    };
  }

  const stages = await loadTenantQuotePipelineStages(admin, membership.tenantId, {
    includeHidden: true,
  });
  const targetStage = stages.find((s) => s.id === stageId);
  if (!targetStage) {
    return { ok: false, error: 'Pipeline stage not found.' };
  }

  if (isAcceptedSystemStage(targetStage)) {
    return {
      ok: false,
      error: 'Accepted is only available when the customer signs in the customer portal.',
    };
  }

  const { data: existing, error: fetchError } = await admin
    .from('tenant_quotes')
    .select('id, status, is_locked, customer_id, pipeline_stage_id, superseded_by_quote_id')
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fetchError || !existing) {
    return { ok: false, error: 'Quote not found in this workspace.' };
  }

  const supersededDenied = supersededQuoteEditDenied(existing.superseded_by_quote_id);
  if (supersededDenied) {
    return { ok: false, error: supersededDenied };
  }

  if (existing.pipeline_stage_id === stageId) {
    return { ok: true };
  }

  if (existing.status === 'expired') {
    return {
      ok: false,
      error:
        'This quote has expired and cannot be changed. Create a new version from the quote thread if needed.',
    };
  }

  if (existing.is_locked) {
    return {
      ok: false,
      error:
        'This quote was accepted and is frozen. Open it and use “Create new version” to change terms.',
    };
  }

  const writes = quoteStageMoveWrites(targetStage);

  if (writes.kind === 'stage_only') {
    const stageOnly = await applyQuotePipelineStageOnly(
      admin,
      membership.tenantId,
      quoteId,
      writes.stageId,
    );
    if (stageOnly.error) return { ok: false, error: stageOnly.error };
    revalidatePath('/tenant/quotes', 'page');
    revalidatePath(`/tenant/quotes/${quoteId}`, 'page');
    return { ok: true };
  }

  const res = await moveTenantQuoteStatus(slug, quoteId, writes.status);
  if (!res.ok) return res;

  if (writes.thenStageId) {
    const stageOnly = await applyQuotePipelineStageOnly(
      admin,
      membership.tenantId,
      quoteId,
      writes.thenStageId,
    );
    if (stageOnly.error) return { ok: false, error: stageOnly.error };
  }

  return { ok: true };
}

function parseOptionalDollarsToCents(
  raw: string,
): { ok: true; cents: number | null } | { ok: false; error: string } {
  const t = raw.trim();
  if (!t) return { ok: true, cents: null };
  const n = Number(t.replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'Enter a valid amount.' };
  const cents = Math.round(n * 100);
  if (!Number.isSafeInteger(cents)) return { ok: false, error: 'Amount too large.' };
  return { ok: true, cents };
}

function parseOptionalDateIso(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  return `${t}T12:00:00.000Z`;
}

async function assertCustomerInTenant(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  customerId: string,
): Promise<boolean> {
  const { data } = await admin
    .from('customers')
    .select('id')
    .eq('id', customerId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  return !!data;
}

async function assertPropertyForCustomer(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  customerId: string,
  propertyId: string,
): Promise<boolean> {
  const { data } = await admin
    .from('tenant_customer_properties')
    .select('id')
    .eq('id', propertyId)
    .eq('tenant_id', tenantId)
    .eq('customer_id', customerId)
    .maybeSingle();
  return !!data;
}

function parseQuoteHeaderPricingFromForm(formData: FormData):
  | {
      ok: true;
      tax_mode: Database['public']['Enums']['quote_tax_mode'];
      tax_rate_bps: number;
      quote_discount_kind: Database['public']['Enums']['quote_discount_kind'];
      quote_discount_value: number;
    }
  | { ok: false; error: string } {
  const tax_mode = parseQuoteTaxMode(String(formData.get('quote_tax_mode') ?? 'none'));
  const taxPct = parsePercentStringToBps(String(formData.get('quote_tax_rate_percent') ?? ''));
  if (!taxPct.ok) return { ok: false, error: taxPct.error };
  const tax_rate_bps = tax_mode === 'none' ? 0 : taxPct.bps;

  const quote_discount_kind = parseQuoteDiscountKind(
    String(formData.get('quote_discount_kind') ?? 'none'),
  );
  let quote_discount_value = 0;
  if (quote_discount_kind === 'percent') {
    const p = parseDiscountPercentToBps(String(formData.get('quote_discount_percent') ?? ''));
    if (!p.ok) return { ok: false, error: p.error };
    quote_discount_value = p.bps;
  } else if (quote_discount_kind === 'fixed_cents') {
    const d = parseDiscountDollarsToCents(String(formData.get('quote_discount_dollars') ?? ''));
    if (!d.ok) return { ok: false, error: d.error };
    quote_discount_value = d.cents;
  }

  return { ok: true, tax_mode, tax_rate_bps, quote_discount_kind, quote_discount_value };
}

function linePayloadFromParsed(lines: ParsedQuoteLineItem[]) {
  return lines.map((l) => ({
    sort_order: l.sort_order,
    service_label: l.service_label,
    display_title: l.display_title,
    frequency: l.frequency,
    frequency_detail: l.frequency_detail,
    amount_cents: l.amount_cents,
    line_discount_kind: l.line_discount_kind,
    line_discount_value: l.line_discount_value,
    pricing_method: l.pricing_method,
    estimated_hours: l.estimated_hours,
    auto_schedule_on_accept: l.auto_schedule_on_accept,
    auto_schedule_visit_count: l.auto_schedule_visit_count,
    service_template_id: l.service_template_id,
    sqft_rate_cents: l.sqft_rate_cents,
    billable_sqft: l.billable_sqft,
    bid_visits: l.bid_visits,
    bid_period: l.bid_period,
    production_sqft_per_hour: l.production_sqft_per_hour,
  }));
}

function applySegmentToPropertySnapshot(
  capabilities: SegmentCapabilities,
  snapshot: QuotePropertySnapshot,
) {
  if (!capabilities.showBedsBaths) {
    snapshot.bedrooms = null;
    snapshot.bathrooms = null;
  }
  if (!capabilities.showSqft) {
    snapshot.sqft = null;
  }
}

async function propertyFactsForQuote(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  propertyId: string | null,
): Promise<{ kind: CustomerPropertyKind | null; sqft: number | null; label: string }> {
  if (!propertyId) return { kind: null, sqft: null, label: '' };
  const { data } = await admin
    .from('tenant_customer_properties')
    .select('property_kind, sqft, label')
    .eq('id', propertyId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  return {
    kind: (data?.property_kind as CustomerPropertyKind | undefined) ?? null,
    sqft: data?.sqft ?? null,
    label: data?.label?.trim() || '',
  };
}

async function writeLocationKindAfterQuoteSave(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  propertyId: string | null,
  kind: CustomerPropertyKind | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!propertyId || !kind) return { ok: true };
  const updated = await admin
    .from('tenant_customer_properties')
    .update({ property_kind: kind })
    .eq('id', propertyId)
    .eq('tenant_id', tenantId);
  if (updated.error) {
    return {
      ok: false,
      error:
        'The quote was saved, but the location property type could not be updated. Open the quote and save it again.',
    };
  }
  return { ok: true };
}

async function persistQuotedCrewSize(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  quoteId: string,
  propertyId: string | null,
  size: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const quoteUpdate = await admin
    .from('tenant_quotes')
    .update({ required_crew_size: size })
    .eq('id', quoteId)
    .eq('tenant_id', tenantId);
  if (quoteUpdate.error) {
    return {
      ok: false,
      error:
        'The quote was saved, but the crew size could not be stored. Open the quote and save it again.',
    };
  }
  if (!propertyId) return { ok: true };

  const propertyUpdate = await admin
    .from('tenant_customer_properties')
    .update({ required_crew_size: size })
    .eq('id', propertyId)
    .eq('tenant_id', tenantId);
  if (propertyUpdate.error) {
    return {
      ok: false,
      error:
        'The quote was saved, but the location crew size could not be updated. Open the quote and save it again.',
    };
  }
  return { ok: true };
}

async function syncPropertyFactsFromSnapshot(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  propertyId: string | null,
  snapshot: QuotePropertySnapshot,
): Promise<typeof LOCATION_FACT_NOTICE | undefined> {
  if (!propertyId) return undefined;

  const patch = quoteLocationFactPatch(snapshot);
  if (Object.keys(patch).length === 0) return undefined;

  const { error } = await admin
    .from('tenant_customer_properties')
    .update(patch)
    .eq('id', propertyId)
    .eq('tenant_id', tenantId);
  if (error) {
    console.error('[createTenantQuote] location facts were not copied');
    return LOCATION_FACT_NOTICE;
  }
  return undefined;
}

function parseInlinePropertyKind(raw: string): CustomerPropertyKind {
  return parseCustomerPropertyKind(raw);
}

const QUOTE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type QuoteAdmin = ReturnType<typeof createAdminClient>;

type OwnedQuote = {
  id: string;
  status: Database['public']['Enums']['quote_status'];
  customerId: string;
  propertyId: string | null;
  title: string;
  isLocked: boolean;
};

function joinQuoteNotices(codes: Array<string | undefined>): string | undefined {
  const unique: string[] = [];
  for (const code of codes) {
    if (!code) continue;
    for (const part of code.split(',')) {
      const trimmed = part.trim();
      if (trimmed && !unique.includes(trimmed)) unique.push(trimmed);
    }
  }
  return unique.length > 0 ? unique.join(',') : undefined;
}

function revalidateQuoteSurfaces(customerId: string, sent: boolean) {
  try {
    revalidatePath('/tenant/quotes', 'page');
    revalidatePath('/tenant/quotes/new', 'page');
    revalidatePath('/tenant/schedule', 'page');
    revalidatePath(`/tenant/customers/${customerId}`, 'page');
    if (sent) invalidateCustomerQuoteBadge(customerId);
  } catch {
    console.error('[createTenantQuote] cache revalidation failed');
  }
}

async function loadOwnedQuote(
  admin: QuoteAdmin,
  tenantId: string,
  quoteId: string,
): Promise<{ state: 'found'; quote: OwnedQuote } | { state: 'missing' } | { state: 'error' }> {
  const { data, error } = await admin
    .from('tenant_quotes')
    .select('id, status, customer_id, property_id, title, is_locked')
    .eq('id', quoteId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) {
    console.error('[createTenantQuote] saved quote could not be reloaded');
    return { state: 'error' };
  }
  if (!data?.id || !data.customer_id || !QUOTE_STATUSES.has(data.status)) {
    return { state: 'missing' };
  }
  return {
    state: 'found',
    quote: {
      id: data.id,
      status: data.status,
      customerId: data.customer_id,
      propertyId: data.property_id,
      title: data.title,
      isLocked: data.is_locked === true,
    },
  };
}

async function storeQuoteEntryCodes(
  admin: QuoteAdmin,
  tenantId: string,
  propertyId: string | null,
  formData: FormData,
): Promise<typeof ENTRY_CODE_NOTICE | undefined> {
  if (!propertyId || formData.get('save_access_codes') !== '1') return undefined;
  try {
    const saved = await savePropertyAccessCodes(
      admin,
      tenantId,
      propertyId,
      parsePropertyAccessCodesFromForm(formData),
    );
    if (saved.ok) return undefined;
  } catch {
    // Encryption or storage failed. Do not log the thrown value; it can carry code material.
  }
  console.error('[createTenantQuote] entry codes were not stored');
  return ENTRY_CODE_NOTICE;
}

function formStateForQuote(quoteId: string, followUps: QuoteCreateFollowUps): QuoteFormState {
  const notices: Array<string | undefined> = [];
  if (followUps.locationFacts === 'failed') notices.push(LOCATION_FACT_NOTICE);
  if (followUps.entryCodes === 'failed') notices.push(ENTRY_CODE_NOTICE);
  if (
    followUps.locationKind === 'failed' ||
    followUps.crew === 'failed' ||
    followUps.promotions === 'failed'
  ) {
    notices.push(QUOTE_FOLLOW_UP_NOTICE);
  }
  if (
    followUps.email === 'failed' ||
    followUps.sms === 'failed' ||
    followUps.webhook === 'failed'
  ) {
    notices.push(QUOTE_NOTIFY_NOTICE);
  }
  if (
    followUps.email === 'unknown' ||
    followUps.sms === 'unknown' ||
    followUps.webhook === 'unknown'
  ) {
    notices.push(QUOTE_IN_FLIGHT_NOTICE);
  }
  const warning = joinQuoteNotices(notices);
  return warning ? { success: true, quoteId, warning } : { success: true, quoteId };
}

async function writeCreateRequest(
  admin: QuoteAdmin,
  tenantId: string,
  idempotencyKey: string,
  patch: { quoteId?: string; followUps: QuoteCreateFollowUpRecord | QuoteCreateFollowUps },
) {
  const { error } = await admin
    .from('tenant_quote_create_requests')
    .update({
      ...(patch.quoteId ? { quote_id: patch.quoteId } : {}),
      follow_ups: patch.followUps as Json,
    })
    .eq('tenant_id', tenantId)
    .eq('idempotency_key', idempotencyKey);
  if (error) console.error('[createTenantQuote] idempotency state was not stored');
}

function stampOwnedFollowUps(
  followUps: QuoteCreateFollowUps,
  ownerToken: string,
  claimedAt: string,
): QuoteCreateFollowUpRecord {
  const record = readFollowUpRecord(followUps);
  for (const step of FOLLOW_UP_KEYS) {
    if (record[step] !== 'pending') continue;
    record.claimedAt[step] = claimedAt;
    record.claimToken[step] = ownerToken;
  }
  return record;
}

async function loadFollowUpRow(
  admin: QuoteAdmin,
  tenantId: string,
  idempotencyKey: string,
): Promise<{ raw: Record<string, unknown>; record: QuoteCreateFollowUpRecord } | null> {
  const { data, error } = await admin
    .from('tenant_quote_create_requests')
    .select('follow_ups')
    .eq('tenant_id', tenantId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (error || !data) return null;
  const raw =
    data.follow_ups && typeof data.follow_ups === 'object' && !Array.isArray(data.follow_ups)
      ? (data.follow_ups as Record<string, unknown>)
      : {};
  return { raw, record: readFollowUpRecord(raw) };
}

/**
 * Compare-and-set the whole follow-up object, and only when this step is still
 * `fromState`. Postgres rechecks the WHERE after a waiting update, so a second
 * replay does not take a step the first one already changed.
 */
async function casFollowUps(input: {
  admin: QuoteAdmin;
  tenantId: string;
  idempotencyKey: string;
  expected: Record<string, unknown>;
  next: QuoteCreateFollowUpRecord;
  step: keyof QuoteCreateFollowUps;
  fromState: FollowUpState;
}): Promise<boolean> {
  const { data, error } = await input.admin
    .from('tenant_quote_create_requests')
    .update({ follow_ups: input.next as Json })
    .eq('tenant_id', input.tenantId)
    .eq('idempotency_key', input.idempotencyKey)
    .filter('follow_ups', 'eq', JSON.stringify(input.expected))
    .filter(`follow_ups->>${input.step}`, 'eq', input.fromState)
    .select('idempotency_key')
    .maybeSingle();
  if (error) {
    console.error('[createTenantQuote] idempotency state was not stored');
    return false;
  }
  return Boolean(data);
}

async function claimFollowUpStep(input: {
  admin: QuoteAdmin;
  tenantId: string;
  idempotencyKey: string;
  step: keyof QuoteCreateFollowUps;
  ownerToken: string;
  nowMs: number;
}): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const loaded = await loadFollowUpRow(input.admin, input.tenantId, input.idempotencyKey);
    if (!loaded) return false;
    const state = loaded.record[input.step];
    if (state === 'ok' || state === 'skipped') return false;
    const stale = isStalePending(loaded.record, input.step, input.nowMs);
    const unknownReady = isUnknownExpired(loaded.record, input.step, input.nowMs);
    if (state !== 'failed' && !stale && !unknownReady) return false;
    const next: QuoteCreateFollowUpRecord = {
      ...loaded.record,
      [input.step]: 'pending',
      claimedAt: { ...loaded.record.claimedAt, [input.step]: new Date(input.nowMs).toISOString() },
      claimToken: { ...loaded.record.claimToken, [input.step]: input.ownerToken },
    };
    if (
      await casFollowUps({
        admin: input.admin,
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        expected: loaded.raw,
        next,
        step: input.step,
        fromState: state,
      })
    ) {
      return true;
    }
  }
  return false;
}

async function commitOwnedStep(input: {
  admin: QuoteAdmin;
  tenantId: string;
  idempotencyKey: string;
  step: keyof QuoteCreateFollowUps;
  nextState: FollowUpState;
  ownerToken: string;
  /** Set while the provider outcome is still unknown. Null clears it. */
  unknownUntil?: string | null;
}): Promise<FollowUpState> {
  let sawOk = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const loaded = await loadFollowUpRow(input.admin, input.tenantId, input.idempotencyKey);
    if (!loaded) return 'failed';
    if (loaded.record[input.step] === 'ok') sawOk = true;
    if (!followUpWriteAllowed(loaded.record, input.step, input.nextState, input.ownerToken)) {
      return loaded.record[input.step];
    }
    const clockMatches =
      input.unknownUntil === undefined ||
      (input.unknownUntil === null
        ? !loaded.record.unknownUntil[input.step]
        : loaded.record.unknownUntil[input.step] === input.unknownUntil);
    if (
      loaded.record[input.step] === input.nextState &&
      loaded.record.claimToken[input.step] === input.ownerToken &&
      clockMatches
    ) {
      return input.nextState;
    }
    const unknownUntil = { ...loaded.record.unknownUntil };
    if (input.unknownUntil === null) delete unknownUntil[input.step];
    else if (typeof input.unknownUntil === 'string') unknownUntil[input.step] = input.unknownUntil;
    const next: QuoteCreateFollowUpRecord = {
      ...loaded.record,
      [input.step]: input.nextState,
      claimToken: { ...loaded.record.claimToken, [input.step]: input.ownerToken },
      unknownUntil,
    };
    if (
      await casFollowUps({
        admin: input.admin,
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        expected: loaded.raw,
        next,
        step: input.step,
        fromState: loaded.record[input.step],
      })
    ) {
      return input.nextState;
    }
  }
  return sawOk ? 'ok' : 'failed';
}

const CHANNEL_STEPS = ['email', 'sms', 'webhook'] as const;

function isQuoteChannel(step: keyof QuoteCreateFollowUps): step is QuoteChannel {
  return step === 'email' || step === 'sms' || step === 'webhook';
}

/** Put a channel claim back so the instance that still owns the provider call can record it. */
async function revertFollowUpClaim(input: {
  admin: QuoteAdmin;
  tenantId: string;
  idempotencyKey: string;
  step: keyof QuoteCreateFollowUps;
  ownerToken: string;
  previous: QuoteCreateFollowUpRecord;
}): Promise<void> {
  const loaded = await loadFollowUpRow(input.admin, input.tenantId, input.idempotencyKey);
  if (!loaded) return;
  if (loaded.record[input.step] !== 'pending') return;
  if (loaded.record.claimToken[input.step] !== input.ownerToken) return;
  const claimedAt = { ...loaded.record.claimedAt };
  const claimToken = { ...loaded.record.claimToken };
  const unknownUntil = { ...loaded.record.unknownUntil };
  const previousClaimedAt = input.previous.claimedAt[input.step];
  const previousToken = input.previous.claimToken[input.step];
  const previousUntil = input.previous.unknownUntil[input.step];
  if (previousClaimedAt) claimedAt[input.step] = previousClaimedAt;
  else delete claimedAt[input.step];
  if (previousToken) claimToken[input.step] = previousToken;
  else delete claimToken[input.step];
  if (previousUntil) unknownUntil[input.step] = previousUntil;
  else delete unknownUntil[input.step];
  const next: QuoteCreateFollowUpRecord = {
    ...loaded.record,
    [input.step]: input.previous[input.step],
    claimedAt,
    claimToken,
    unknownUntil,
  };
  await casFollowUps({
    admin: input.admin,
    tenantId: input.tenantId,
    idempotencyKey: input.idempotencyKey,
    expected: loaded.raw,
    next,
    step: input.step,
    fromState: 'pending',
  });
}

type QuoteCreateClaim =
  | { state: 'new' }
  | { state: 'in_flight' }
  | { state: 'replay'; quoteId: string; followUps: QuoteCreateFollowUps }
  | { state: 'error'; missingTable: boolean };

function missingQuoteCreateTable(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const message = (error.message ?? '').toLowerCase();
  return (
    message.includes('tenant_quote_create_requests') &&
    (message.includes('does not exist') || message.includes('schema cache'))
  );
}

async function claimQuoteCreate(
  admin: QuoteAdmin,
  tenantId: string,
  idempotencyKey: string,
): Promise<QuoteCreateClaim> {
  const inserted = await admin
    .from('tenant_quote_create_requests')
    .insert({
      tenant_id: tenantId,
      idempotency_key: idempotencyKey,
      follow_ups: {} as Json,
    })
    .select('quote_id, follow_ups')
    .maybeSingle();

  if (!inserted.error) return { state: 'new' };
  if (inserted.error.code !== '23505') {
    console.error('[createTenantQuote] idempotency claim failed');
    return { state: 'error', missingTable: missingQuoteCreateTable(inserted.error) };
  }

  const existing = await admin
    .from('tenant_quote_create_requests')
    .select('quote_id, follow_ups')
    .eq('tenant_id', tenantId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (existing.error) {
    console.error('[createTenantQuote] idempotency claim failed');
    return { state: 'error', missingTable: missingQuoteCreateTable(existing.error) };
  }
  const quoteId = existing.data?.quote_id ?? '';
  if (!QUOTE_ID_RE.test(quoteId)) return { state: 'in_flight' };
  return { state: 'replay', quoteId, followUps: readFollowUps(existing.data?.follow_ups) }; // states only; replay reloads claim clocks
}

async function releaseQuoteCreateClaim(
  admin: QuoteAdmin,
  tenantId: string,
  idempotencyKey: string,
) {
  const { error } = await admin
    .from('tenant_quote_create_requests')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('idempotency_key', idempotencyKey);
  if (error) console.error('[createTenantQuote] idempotency claim was not released');
}

const CONFIRM_QUOTE_ERROR =
  'This quote could not be confirmed. Check the quotes list before saving again.';

const MISSING_QUOTE_CREATE_TABLE_ERROR =
  'Quote saving needs database migration 0127_quote_create_idempotency. Apply that migration, then check the quotes list before saving again.';

function replayIdleResult(quoteId: string, followUps: QuoteCreateFollowUps): QuoteFormState {
  const form = formStateForQuote(quoteId, followUps);
  if (!hasUnsettledFollowUp(followUps)) return form;
  return {
    ...form,
    warning: joinQuoteNotices([form.warning, QUOTE_IN_FLIGHT_NOTICE]),
  };
}

function quoteReplayBlocked(quote: OwnedQuote): boolean {
  return (
    quote.isLocked ||
    quote.status === 'accepted' ||
    quote.status === 'declined' ||
    quote.status === 'expired'
  );
}

/**
 * Writes that run after the quote row exists. Only steps in `run` are attempted.
 * Each finished step is stored before the next one starts.
 */
async function finishCreatedQuote(input: {
  admin: QuoteAdmin;
  tenantId: string;
  idempotencyKey: string;
  quoteId: string;
  customerId: string;
  propertyId: string | null;
  title: string;
  formData: FormData;
  propertySnapshot: QuotePropertySnapshot;
  locationKindToWrite: CustomerPropertyKind | null | false;
  crewSize: number | null;
  statusToApply: Database['public']['Enums']['quote_status'] | null;
  promotionSave: Parameters<typeof saveQuotePromotionSideEffects>[1] | null;
  followUps: QuoteCreateFollowUps;
  ownerToken: string;
  run: Record<keyof QuoteCreateFollowUps, boolean>;
  /** Replay claimed this channel in JSON before the lease. Put that claim back if the lease is held. */
  revertChannel?: (step: QuoteChannel) => Promise<void>;
}): Promise<QuoteFormState> {
  const followUps: QuoteCreateFollowUps = { ...input.followUps };
  const commit = async (
    step: keyof QuoteCreateFollowUps,
    nextState: FollowUpState,
    unknownUntil?: string | null,
  ) => {
    followUps[step] = await commitOwnedStep({
      admin: input.admin,
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      step,
      nextState,
      ownerToken: input.ownerToken,
      unknownUntil,
    });
  };

  if (input.run.locationFacts) {
    const notice = await syncPropertyFactsFromSnapshot(
      input.admin,
      input.tenantId,
      input.propertyId,
      input.propertySnapshot,
    );
    followUps.locationFacts = notice ? 'failed' : 'ok';
    await commit('locationFacts', followUps.locationFacts);
  }

  if (input.run.entryCodes) {
    const notice = await storeQuoteEntryCodes(
      input.admin,
      input.tenantId,
      input.propertyId,
      input.formData,
    );
    followUps.entryCodes = notice ? 'failed' : 'ok';
    await commit('entryCodes', followUps.entryCodes);
  }

  const verify = await input.admin
    .from('tenant_quotes')
    .select('id')
    .eq('id', input.quoteId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  let extraFollowUpFailed = Boolean(verify.error || !verify.data);
  if (extraFollowUpFailed) {
    console.error('[createTenantQuote] saved quote could not be reloaded');
  }

  if (input.run.locationKind) {
    if (input.locationKindToWrite === false) {
      console.error('[createTenantQuote] location property type was not updated');
      followUps.locationKind = 'failed';
    } else {
      const kindSaved = await writeLocationKindAfterQuoteSave(
        input.admin,
        input.tenantId,
        input.propertyId,
        input.locationKindToWrite,
      );
      followUps.locationKind = kindSaved.ok ? 'ok' : 'failed';
      if (!kindSaved.ok) {
        console.error('[createTenantQuote] location property type was not updated');
      }
    }
    await commit('locationKind', followUps.locationKind);
  }

  if (input.statusToApply) {
    const staged = await applyQuoteStatusAndStage(
      input.admin,
      input.tenantId,
      input.quoteId,
      input.statusToApply,
    );
    if (staged.error) {
      console.error('[createTenantQuote] quote status was not stored');
      extraFollowUpFailed = true;
    }
  }

  if (input.run.crew) {
    if (input.crewSize == null) {
      console.error('[createTenantQuote] crew size was not stored');
      followUps.crew = 'failed';
    } else {
      const crewSaved = await persistQuotedCrewSize(
        input.admin,
        input.tenantId,
        input.quoteId,
        input.propertyId,
        input.crewSize,
      );
      followUps.crew = crewSaved.ok ? 'ok' : 'failed';
      if (!crewSaved.ok) console.error('[createTenantQuote] crew size was not stored');
    }
    await commit('crew', followUps.crew);
  }

  if (input.run.promotions) {
    if (!input.promotionSave) {
      followUps.promotions = 'failed';
    } else {
      try {
        await saveQuotePromotionSideEffects(input.admin, input.promotionSave);
        followUps.promotions = 'ok';
      } catch {
        console.error('[createTenantQuote] promotion details were not stored');
        followUps.promotions = 'failed';
      }
    }
    await commit('promotions', followUps.promotions);
  }

  const notifyInput = {
    tenantId: input.tenantId,
    quoteId: input.quoteId,
    quoteTitle: input.title,
    customerId: input.customerId,
  };
  const heldChannels = new Set<(typeof CHANNEL_STEPS)[number]>();
  for (const step of CHANNEL_STEPS) {
    if (!input.run[step]) continue;
    if (tryAcquireQuoteChannelLease(input.idempotencyKey, step)) heldChannels.add(step);
  }
  const sendChannel = async (
    step: (typeof CHANNEL_STEPS)[number],
    run: (providerKey: string) => Promise<{ ok: boolean }>,
  ) => {
    if (!heldChannels.has(step)) return;
    try {
      const nowMs = Date.now();
      const lease = await claimQuoteChannelSend({
        admin: input.admin,
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        channel: step,
        ownerToken: input.ownerToken,
        quoteId: input.quoteId,
        nowMs,
      });
      if (!lease.ok) {
        await commit(step, 'failed', null);
        return;
      }
      if (!lease.claimed) {
        if (lease.state === 'ok') await commit(step, 'ok', null);
        else if (input.revertChannel) await input.revertChannel(step);
        return;
      }
      const providerKey = lease.providerKey;
      const signal = AbortSignal.timeout(channelSendTimeoutMs());
      const provider = run(providerKey);
      const timeout = new Promise<'timeout'>((resolve) => {
        if (signal.aborted) {
          resolve('timeout');
          return;
        }
        signal.addEventListener('abort', () => resolve('timeout'), { once: true });
      });
      const leaseInput = {
        admin: input.admin,
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        channel: step,
        ownerToken: input.ownerToken,
      };
      const recordLateChannelResult = async (state: 'ok' | 'failed') => {
        try {
          const settledLate = await settleQuoteChannelSend({
            ...leaseInput,
            state,
            nowMs: Date.now(),
          });
          if (!settledLate) return;
          await commit(step, state, null);
        } catch {
          console.error('[createTenantQuote] channel result was not stored');
        }
      };
      const winner = await Promise.race([
        provider.then(
          (result) => (result.ok ? ('ok' as const) : ('failed' as const)),
          () => 'failed' as const,
        ),
        timeout,
      ]);
      if (winner === 'timeout') {
        await markQuoteChannelUnknown(leaseInput);
        await commit(step, 'unknown', lease.leaseExpiresAt);
        void provider.then(
          (result) => {
            void recordLateChannelResult(result.ok ? 'ok' : 'failed');
          },
          () => {
            void recordLateChannelResult('failed');
          },
        );
        return;
      }
      const settled = await settleQuoteChannelSend({
        ...leaseInput,
        state: winner,
        nowMs: Date.now(),
      });
      if (settled) await commit(step, winner, null);
    } finally {
      releaseQuoteChannelLease(input.idempotencyKey, step);
    }
  };
  await sendChannel('email', (providerKey) =>
    sendQuoteNotificationEmail(input.admin, 'quote_sent', {
      ...notifyInput,
      idempotencyKey: providerKey,
    }),
  );
  await sendChannel('sms', (providerKey) =>
    sendQuoteNotificationSms(input.admin, 'quote_sent', {
      ...notifyInput,
      idempotencyKey: providerKey,
    }),
  );
  await sendChannel('webhook', (providerKey) =>
    emitQuoteWebhookEvent(input.admin, 'quote.sent', {
      ...notifyInput,
      status: 'sent',
      eventId: providerKey,
    }),
  );
  if (
    followUps.email === 'failed' ||
    followUps.sms === 'failed' ||
    followUps.webhook === 'failed'
  ) {
    console.error('[createTenantQuote] customer notification was not sent');
  }

  const markedSent =
    input.statusToApply === 'sent' || input.run.email || input.run.sms || input.run.webhook;
  revalidateQuoteSurfaces(input.customerId, markedSent);
  const form = formStateForQuote(input.quoteId, followUps);
  if (extraFollowUpFailed) {
    form.warning = joinQuoteNotices([form.warning, QUOTE_FOLLOW_UP_NOTICE]);
  }
  return form;
}

async function rebuildPromotionSave(
  admin: QuoteAdmin,
  tenantId: string,
  customerId: string,
  propertyId: string | null,
  formData: FormData,
): Promise<Parameters<typeof saveQuotePromotionSideEffects>[1] | null> {
  try {
    const capabilities = await loadTenantSegmentCapabilities(admin, tenantId);
    const structured = parseQuoteWizardStructuredFromForm(
      formData,
      defaultPropertyKind(capabilities),
    );
    const propertyFacts = await propertyFactsForQuote(admin, tenantId, propertyId);
    const locationKindPlan = planQuoteLocationKind({
      capabilities,
      savedKind: propertyFacts.kind,
      locationLabel: propertyFacts.label,
      postedCorrection: String(formData.get('correct_location_property_kind') ?? ''),
    });
    if (!locationKindPlan.ok) return null;
    const parsedLines = parseQuoteLineItemsFromForm(formData, {
      allowPerSqft: capabilities.sqftBids,
      propertyKind: locationKindPlan.resultingKind,
      defaultSqft: structured.propertySnapshot.sqft ?? propertyFacts.sqft,
    });
    if (!parsedLines.ok) return null;
    const enrichedLines = await enrichParsedQuoteLines(
      admin,
      tenantId,
      locationKindPlan.resultingKind,
      parsedLines.lines,
    );
    if ('error' in enrichedLines) return null;
    const pricing = parseQuoteHeaderPricingFromForm(formData);
    if (!pricing.ok) return null;
    const headerParsed = parseOptionalDollarsToCents(String(formData.get('amount_dollars') ?? ''));
    if (!headerParsed.ok) return null;
    const headerSubtotal = enrichedLines.lines.length > 0 ? null : headerParsed.cents;
    const priced = await computeQuotePricingWithPromotions(admin, {
      tenantId,
      customerId,
      lines: enrichedLines.lines.map((line) => ({
        amount_cents: line.amount_cents,
        line_discount_kind: line.line_discount_kind,
        line_discount_value: line.line_discount_value,
      })),
      header_subtotal_cents: headerSubtotal,
      tax_mode: pricing.tax_mode,
      tax_rate_bps: pricing.tax_rate_bps,
      manualPricing: {
        quote_discount_kind: pricing.quote_discount_kind,
        quote_discount_value: pricing.quote_discount_value,
      },
      rawPromoCode: '',
      rawWalletCreditDollars: '',
    });
    if (!priced.ok) return null;
    return {
      tenantId,
      quoteId: '',
      customerId,
      promotionFields: priced.promotionFields,
      quoteDiscountCents: priced.totalsBeforeWallet.quote_discount_cents,
    };
  } catch {
    console.error('[createTenantQuote] promotion details were not stored');
    return null;
  }
}

function withRemainingPending(
  quoteId: string,
  form: QuoteFormState,
  followUps: QuoteCreateFollowUps,
) {
  if (!hasUnsettledFollowUp(followUps)) return form;
  return {
    ...form,
    quoteId,
    success: true as const,
    warning: joinQuoteNotices([form.warning, QUOTE_IN_FLIGHT_NOTICE]),
  };
}

/** Replay of the same wizard key. Never changes quote status and never notifies a channel that already succeeded. */
async function replayQuoteCreate(input: {
  admin: QuoteAdmin;
  tenantId: string;
  idempotencyKey: string;
  quoteId: string;
  followUps: QuoteCreateFollowUps;
  formData: FormData;
}): Promise<QuoteFormState> {
  const loaded = await loadOwnedQuote(input.admin, input.tenantId, input.quoteId);
  if (loaded.state !== 'found') return { error: CONFIRM_QUOTE_ERROR };
  const quote = loaded.quote;
  const stored = await loadFollowUpRow(input.admin, input.tenantId, input.idempotencyKey);
  const record = stored?.record ?? readFollowUpRecord(input.followUps);
  const nowMs = Date.now();
  const blocked = quoteReplayBlocked(quote);
  const mayNotify = quote.status === 'sent' && !blocked;
  const retryable = (blocked ? [] : retryableFollowUpSteps(record, nowMs)).filter((step) =>
    step === 'email' || step === 'sms' || step === 'webhook' ? mayNotify : true,
  );

  if (retryable.length === 0) return replayIdleResult(quote.id, record);

  const ownerToken = crypto.randomUUID();
  const won = new Set<keyof QuoteCreateFollowUps>();
  const channelSnapshots = new Map<QuoteChannel, QuoteCreateFollowUpRecord>();
  for (const step of retryable) {
    if (isQuoteChannel(step) && quoteChannelLeaseHeld(input.idempotencyKey, step)) {
      continue;
    }
    const loaded = await loadFollowUpRow(input.admin, input.tenantId, input.idempotencyKey);
    if (!loaded) continue;
    const previous: QuoteCreateFollowUpRecord = {
      ...loaded.record,
      claimedAt: { ...loaded.record.claimedAt },
      claimToken: { ...loaded.record.claimToken },
      unknownUntil: { ...loaded.record.unknownUntil },
    };
    if (
      !(await claimFollowUpStep({
        admin: input.admin,
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        step,
        ownerToken,
        nowMs,
      }))
    ) {
      continue;
    }
    if (isQuoteChannel(step)) channelSnapshots.set(step, previous);
    won.add(step);
  }
  if (won.size === 0) {
    const latest = await loadFollowUpRow(input.admin, input.tenantId, input.idempotencyKey);
    return replayIdleResult(quote.id, latest?.record ?? record);
  }

  const capabilities = await loadTenantSegmentCapabilities(input.admin, input.tenantId);
  const structured = parseQuoteWizardStructuredFromForm(
    input.formData,
    defaultPropertyKind(capabilities),
  );
  applySegmentToPropertySnapshot(capabilities, structured.propertySnapshot);
  const propertyFacts = await propertyFactsForQuote(input.admin, input.tenantId, quote.propertyId);
  const locationKindPlan = planQuoteLocationKind({
    capabilities,
    savedKind: propertyFacts.kind,
    locationLabel: propertyFacts.label,
    postedCorrection: String(input.formData.get('correct_location_property_kind') ?? ''),
  });
  const crewSize = parseRequiredCrewSize(input.formData.get('required_crew_size'));
  const promotionSave = won.has('promotions')
    ? await rebuildPromotionSave(
        input.admin,
        input.tenantId,
        quote.customerId,
        quote.propertyId,
        input.formData,
      )
    : null;
  if (promotionSave) promotionSave.quoteId = quote.id;

  const finished = await finishCreatedQuote({
    admin: input.admin,
    tenantId: input.tenantId,
    idempotencyKey: input.idempotencyKey,
    quoteId: quote.id,
    customerId: quote.customerId,
    propertyId: quote.propertyId,
    title: quote.title,
    formData: input.formData,
    propertySnapshot: structured.propertySnapshot,
    locationKindToWrite: locationKindPlan.ok ? locationKindPlan.kindToWrite : false,
    crewSize: crewSize.ok ? crewSize.size : null,
    statusToApply: null,
    promotionSave,
    followUps: record,
    ownerToken,
    revertChannel: async (step) => {
      const previous = channelSnapshots.get(step);
      if (!previous) return;
      await revertFollowUpClaim({
        admin: input.admin,
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        step,
        ownerToken,
        previous,
      });
    },
    run: {
      entryCodes: won.has('entryCodes'),
      locationFacts: won.has('locationFacts'),
      locationKind: won.has('locationKind'),
      crew: won.has('crew'),
      promotions: won.has('promotions'),
      email: won.has('email'),
      sms: won.has('sms'),
      webhook: won.has('webhook'),
    },
  });
  const latest = await loadFollowUpRow(input.admin, input.tenantId, input.idempotencyKey);
  return withRemainingPending(quote.id, finished, latest?.record ?? record);
}

export async function createTenantQuote(
  _prev: QuoteFormState,
  formData: FormData,
): Promise<QuoteFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const title = String(formData.get('title') ?? '').trim();
  const customerSource = String(formData.get('customer_source') ?? 'existing').trim();
  const propertySource = String(formData.get('property_source') ?? 'existing').trim();
  const saveIntent = String(formData.get('save_intent') ?? 'draft').trim();
  let initialStatus: Database['public']['Enums']['quote_status'] =
    saveIntent === 'send' ? 'sent' : 'draft';
  let consultationSavedAsDraft = false;
  const leadId = String(formData.get('lead_id') ?? '').trim();
  const customerRaw = String(formData.get('customer_id') ?? '').trim();
  const propertyRaw = String(formData.get('property_id') ?? '').trim();
  const amountRaw = String(formData.get('amount_dollars') ?? '');
  const notes = String(formData.get('notes') ?? '').trim();
  const validUntilRaw = String(formData.get('valid_until') ?? '');
  const inlineFirstName = String(formData.get('inline_customer_first_name') ?? '').trim();
  const inlineLastName = String(formData.get('inline_customer_last_name') ?? '').trim();
  const inlineEmail = String(formData.get('inline_customer_email') ?? '')
    .trim()
    .toLowerCase();
  const inlinePhone = String(formData.get('inline_customer_phone') ?? '').trim();
  const inlinePropertyAddress = String(formData.get('inline_property_address_line1') ?? '').trim();
  const inlinePropertyCity = String(formData.get('inline_property_city') ?? '').trim();
  const inlinePropertyState = String(formData.get('inline_property_state') ?? '').trim();
  const inlinePropertyPostal = String(formData.get('inline_property_postal_code') ?? '').trim();
  const inlinePropertyKindRaw = String(formData.get('inline_property_kind') ?? '').trim();

  if (!slug || !title) {
    return { error: 'Workspace and quote title are required.' };
  }

  const idempotencyKey = String(formData.get('create_idempotency_key') ?? '').trim();
  if (!QUOTE_ID_RE.test(idempotencyKey)) {
    return { error: 'Refresh the quote form and save again.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/quotes/new');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return { error: permissionDeniedMessage(error) ?? 'You cannot create quotes.' };
  }
  const capabilities = await loadTenantSegmentCapabilities(admin, membership.tenantId);
  const structured = parseQuoteWizardStructuredFromForm(
    formData,
    defaultPropertyKind(capabilities),
  );
  const inlinePropertyKind = inlinePropertyKindRaw
    ? parseInlinePropertyKind(inlinePropertyKindRaw)
    : defaultPropertyKind(capabilities);
  applySegmentToPropertySnapshot(capabilities, structured.propertySnapshot);
  const quotedKind = structured.jobType ?? inlinePropertyKind;
  const quotedKindError = propertyKindWriteError(capabilities, quotedKind);
  if (quotedKindError) return { error: quotedKindError };
  if (customerSource === 'new' || propertySource === 'new') {
    const inlineKindError = propertyKindWriteError(capabilities, inlinePropertyKind);
    if (inlineKindError) return { error: inlineKindError };
  }

  let customerId: string;
  let defaultPropertyId: string | null = null;
  if (customerSource === 'new') {
    const existingMatch = inlineEmail
      ? await findTenantCustomerByEmail(admin, membership.tenantId, inlineEmail)
      : null;
    if (existingMatch) {
      customerId = existingMatch.customerId;
      const matchedPropertyId = await findMatchingCustomerProperty(
        admin,
        membership.tenantId,
        customerId,
        {
          line1: inlinePropertyAddress,
          city: inlinePropertyCity,
          state: inlinePropertyState,
          postalCode: inlinePropertyPostal,
        },
      );
      if (matchedPropertyId) {
        defaultPropertyId = matchedPropertyId;
      } else if (inlinePropertyAddress) {
        const createdProperty = await createTenantPropertyInlineForQuote({
          admin,
          tenantId: membership.tenantId,
          customerId,
          property: inlinePropertyDeferringLocationFacts({
            address_line1: inlinePropertyAddress || undefined,
            city: inlinePropertyCity || undefined,
            state: inlinePropertyState || undefined,
            postal_code: inlinePropertyPostal || undefined,
            property_kind: inlinePropertyKind,
            site_notes: structured.propertySnapshot.access_notes ?? undefined,
            bedrooms: structured.propertySnapshot.bedrooms ?? undefined,
            bathrooms: structured.propertySnapshot.bathrooms ?? undefined,
            sqft: structured.propertySnapshot.sqft ?? undefined,
            stories: structured.propertySnapshot.stories ?? undefined,
          }),
        });
        if (!createdProperty.ok) {
          return { error: createdProperty.error };
        }
        defaultPropertyId = createdProperty.propertyId;
      }
      revalidatePath('/tenant/customers', 'page');
      revalidatePath(`/tenant/customers/${customerId}`, 'page');
    } else {
      const created = await createTenantCustomerInlineForQuote({
        admin,
        tenantId: membership.tenantId,
        firstName: inlineFirstName,
        lastName: inlineLastName,
        email: inlineEmail,
        phone: inlinePhone,
        property: inlinePropertyDeferringLocationFacts({
          address_line1: inlinePropertyAddress || undefined,
          city: inlinePropertyCity || undefined,
          state: inlinePropertyState || undefined,
          postal_code: inlinePropertyPostal || undefined,
          property_kind: inlinePropertyKind,
          site_notes: structured.propertySnapshot.access_notes ?? undefined,
          bedrooms: structured.propertySnapshot.bedrooms ?? undefined,
          bathrooms: structured.propertySnapshot.bathrooms ?? undefined,
          sqft: structured.propertySnapshot.sqft ?? undefined,
          stories: structured.propertySnapshot.stories ?? undefined,
        }),
      });
      if (!created.ok) {
        return { error: created.error };
      }
      customerId = created.customerId;
      defaultPropertyId = created.propertyId;
      revalidatePath('/tenant/customers', 'page');

      const auth = await getAuthContext();
      const invite = await ensureCustomerPortalInvite({
        admin,
        tenantId: membership.tenantId,
        customerId,
        invitedByUserId: auth?.user.id ?? null,
        sendEmail: true,
      });
      if (!invite.ok) {
        console.warn('[createTenantQuote] Portal invite not sent:', invite.error);
      }
    }
  } else {
    if (!customerRaw) {
      return { error: 'Select a customer or create a new one before saving the quote.' };
    }
    const ok = await assertCustomerInTenant(admin, membership.tenantId, customerRaw);
    if (!ok) return { error: 'Customer not found in this workspace.' };
    customerId = customerRaw;

    if (propertySource === 'new') {
      const createdProperty = await createTenantPropertyInlineForQuote({
        admin,
        tenantId: membership.tenantId,
        customerId,
        property: inlinePropertyDeferringLocationFacts({
          address_line1: inlinePropertyAddress || undefined,
          city: inlinePropertyCity || undefined,
          state: inlinePropertyState || undefined,
          postal_code: inlinePropertyPostal || undefined,
          property_kind: inlinePropertyKind,
          site_notes: structured.propertySnapshot.access_notes ?? undefined,
          bedrooms: structured.propertySnapshot.bedrooms ?? undefined,
          bathrooms: structured.propertySnapshot.bathrooms ?? undefined,
          sqft: structured.propertySnapshot.sqft ?? undefined,
          stories: structured.propertySnapshot.stories ?? undefined,
        }),
      });
      if (!createdProperty.ok) {
        return { error: createdProperty.error };
      }
      defaultPropertyId = createdProperty.propertyId;
      revalidatePath('/tenant/customers', 'page');
      revalidatePath(`/tenant/customers/${customerId}`, 'page');
    }
  }

  let propertyId: string | null = null;
  if (customerSource === 'existing' && propertySource === 'existing' && propertyRaw) {
    const ok = await assertPropertyForCustomer(admin, membership.tenantId, customerId, propertyRaw);
    if (!ok) return { error: 'Service location does not belong to this customer.' };
    propertyId = propertyRaw;
  } else if (defaultPropertyId) {
    propertyId = defaultPropertyId;
  }

  const propertyFacts = await propertyFactsForQuote(admin, membership.tenantId, propertyId);
  const locationKindPlan = planQuoteLocationKind({
    capabilities,
    savedKind: propertyFacts.kind,
    locationLabel: propertyFacts.label,
    postedCorrection: String(formData.get('correct_location_property_kind') ?? ''),
  });
  if (!locationKindPlan.ok) return { error: locationKindPlan.error };
  const linePropertyKind = locationKindPlan.resultingKind ?? quotedKind;
  const parsedLines = parseQuoteLineItemsFromForm(formData, {
    allowPerSqft: capabilities.sqftBids,
    propertyKind: linePropertyKind,
    defaultSqft: structured.propertySnapshot.sqft ?? propertyFacts.sqft,
  });
  if (!parsedLines.ok) {
    return { error: parsedLines.error };
  }

  const enrichedLines = await enrichParsedQuoteLines(
    admin,
    membership.tenantId,
    linePropertyKind,
    parsedLines.lines,
  );
  if ('error' in enrichedLines) {
    return { error: enrichedLines.error };
  }
  const quoteLines = enrichedLines.lines;

  if (initialStatus === 'sent') {
    if (quoteLines.length === 0) {
      return { error: 'Add at least one priced service line before sending to the customer.' };
    }
    if (!validUntilRaw.trim()) {
      return { error: 'Set a valid-until date before sending to the customer.' };
    }
    const consultationGate = await assertCustomerEligibleForQuoteSend(
      admin,
      membership.tenantId,
      customerId,
      propertyId,
    );
    if (!consultationGate.ok) {
      initialStatus = 'draft';
      consultationSavedAsDraft = true;
    }
  }

  const pricing = parseQuoteHeaderPricingFromForm(formData);
  if (!pricing.ok) return { error: pricing.error };

  const validUntil = parseOptionalDateIso(validUntilRaw);

  const headerParsed = parseOptionalDollarsToCents(amountRaw);
  if (!headerParsed.ok) return { error: headerParsed.error };
  const headerSubtotal = quoteLines.length > 0 ? null : headerParsed.cents;

  const priced = await computeQuotePricingWithPromotions(admin, {
    tenantId: membership.tenantId,
    customerId,
    lines: quoteLines.map((l) => ({
      amount_cents: l.amount_cents,
      line_discount_kind: l.line_discount_kind,
      line_discount_value: l.line_discount_value,
    })),
    header_subtotal_cents: headerSubtotal,
    tax_mode: pricing.tax_mode,
    tax_rate_bps: pricing.tax_rate_bps,
    manualPricing: {
      quote_discount_kind: pricing.quote_discount_kind,
      quote_discount_value: pricing.quote_discount_value,
    },
    rawPromoCode: '',
    rawWalletCreditDollars: '',
  });
  if (!priced.ok) return { error: priced.error };

  const amountCents = priced.amountCents;
  const quoteDiscountKind = priced.promotionFields.quote_discount_kind;
  const quoteDiscountValue = priced.promotionFields.quote_discount_value;

  const linePayload = linePayloadFromParsed(quoteLines);
  const crewSize = parseRequiredCrewSize(formData.get('required_crew_size'));
  if (!crewSize.ok) return { error: crewSize.error };

  const claim = await claimQuoteCreate(admin, membership.tenantId, idempotencyKey);
  if (claim.state === 'error') {
    return {
      error: claim.missingTable ? MISSING_QUOTE_CREATE_TABLE_ERROR : CONFIRM_QUOTE_ERROR,
    };
  }
  if (claim.state === 'in_flight') {
    return {
      error:
        'This quote is already being saved. Wait a moment, then check the quotes list before saving again.',
    };
  }
  if (claim.state === 'replay') {
    return replayQuoteCreate({
      admin,
      tenantId: membership.tenantId,
      idempotencyKey,
      quoteId: claim.quoteId,
      followUps: claim.followUps,
      formData,
    });
  }

  const rpc = await admin.rpc('tenant_quote_create_with_line_items', {
    p_tenant_id: membership.tenantId,
    p_customer_id: customerId,
    p_property_id: propertyId,
    p_title: title,
    p_status: initialStatus,
    p_amount_cents: amountCents,
    p_notes: structured.customerNotes || notes || null,
    p_valid_until: validUntil,
    p_tax_mode: pricing.tax_mode,
    p_tax_rate_bps: pricing.tax_rate_bps,
    p_quote_discount_kind: quoteDiscountKind,
    p_quote_discount_value: quoteDiscountValue,
    p_line_items: linePayload,
    p_job_type: structured.jobType,
    p_scope_snapshot: structured.scopeSnapshot,
    p_property_snapshot: structured.propertySnapshot,
    p_internal_notes: structured.internalNotes,
  });

  if (rpc.error) {
    await releaseQuoteCreateClaim(admin, membership.tenantId, idempotencyKey);
    return { error: rpc.error.message };
  }

  const newId = typeof rpc.data === 'string' ? rpc.data.trim() : '';
  if (!newId || !QUOTE_ID_RE.test(newId)) {
    await releaseQuoteCreateClaim(admin, membership.tenantId, idempotencyKey);
    return {
      error:
        'We could not save this quote. If you recently updated the app, apply pending database migrations and try again.',
    };
  }

  const ownerToken = crypto.randomUUID();
  const followUps = stampOwnedFollowUps(
    initialFollowUps(initialStatus === 'sent'),
    ownerToken,
    new Date().toISOString(),
  );
  await writeCreateRequest(admin, membership.tenantId, idempotencyKey, {
    quoteId: newId,
    followUps,
  });

  if (QUOTE_ID_RE.test(leadId)) {
    const { error: leadError } = await admin
      .from('tenant_marketing_leads')
      .update({ status: 'converted', customer_id: customerId })
      .eq('id', leadId)
      .eq('tenant_id', membership.tenantId);
    if (leadError) {
      console.warn('[createTenantQuote] Lead status was not updated:', leadError.message);
    } else {
      revalidatePath('/tenant/settings/website/leads', 'page');
    }
  }

  const sending = initialStatus === 'sent';
  const withConsultationNotice = (form: QuoteFormState): QuoteFormState =>
    consultationSavedAsDraft
      ? {
          ...form,
          warning: joinQuoteNotices([form.warning, QUOTE_CONSULTATION_DRAFT_NOTICE]),
        }
      : form;
  try {
    return withConsultationNotice(
      await finishCreatedQuote({
        admin,
        tenantId: membership.tenantId,
        idempotencyKey,
        quoteId: newId,
        customerId,
        propertyId,
        title,
        formData,
        propertySnapshot: structured.propertySnapshot,
        locationKindToWrite: locationKindPlan.kindToWrite,
        crewSize: crewSize.size,
        statusToApply: initialStatus,
        promotionSave: {
          tenantId: membership.tenantId,
          quoteId: newId,
          customerId,
          promotionFields: priced.promotionFields,
          quoteDiscountCents: priced.totalsBeforeWallet.quote_discount_cents,
        },
        followUps,
        ownerToken,
        run: {
          entryCodes: true,
          locationFacts: true,
          locationKind: true,
          crew: true,
          promotions: true,
          email: sending,
          sms: sending,
          webhook: sending,
        },
      }),
    );
  } catch {
    console.error('[createTenantQuote] follow-up after save failed');
    for (const step of FOLLOW_UP_KEYS) {
      if (followUps[step] !== 'pending') continue;
      await commitOwnedStep({
        admin,
        tenantId: membership.tenantId,
        idempotencyKey,
        step,
        nextState: 'failed',
        ownerToken,
      });
    }
    revalidateQuoteSurfaces(customerId, sending);
    return withConsultationNotice({
      success: true,
      quoteId: newId,
      warning: QUOTE_FOLLOW_UP_NOTICE,
    });
  }
}

export async function updateTenantQuote(
  _prev: QuoteFormState,
  formData: FormData,
): Promise<QuoteFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const quoteId = String(formData.get('quote_id') ?? '').trim();
  const title = String(formData.get('title') ?? '').trim();
  const statusRaw = String(formData.get('status') ?? 'draft').trim();
  const customerRaw = String(formData.get('customer_id') ?? '').trim();
  const propertyRaw = String(formData.get('property_id') ?? '').trim();
  const amountRaw = String(formData.get('amount_dollars') ?? '');
  const notes = String(formData.get('notes') ?? '').trim();
  const validUntilRaw = String(formData.get('valid_until') ?? '');

  if (!slug || !quoteId || !title) {
    return { error: 'Workspace, quote, and title are required.' };
  }

  const status = QUOTE_STATUSES.has(statusRaw as Database['public']['Enums']['quote_status'])
    ? (statusRaw as Database['public']['Enums']['quote_status'])
    : 'draft';

  if (status === 'accepted') {
    return {
      error:
        'Quotes can only be marked accepted from the customer portal after the customer signs. Leave status as Sent until they accept.',
    };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${quoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return { error: permissionDeniedMessage(error) ?? 'You cannot edit quotes.' };
  }
  const capabilities = await loadTenantSegmentCapabilities(admin, membership.tenantId);

  const { data: existing, error: fetchError } = await admin
    .from('tenant_quotes')
    .select(
      'id, is_locked, status, customer_id, title, scope_snapshot, property_snapshot, internal_notes, job_type, quote_group_id, version_number, currency, required_crew_size, superseded_by_quote_id',
    )
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fetchError || !existing) {
    return { error: 'Quote not found in this workspace.' };
  }

  const supersededDenied = supersededQuoteEditDenied(existing.superseded_by_quote_id);
  if (supersededDenied) {
    return { error: supersededDenied };
  }

  if ((existing.status as string) === 'expired') {
    return {
      error:
        'This quote has expired and cannot be edited. Create a new version from the quote thread with a new valid-until date if the customer still wants the work.',
    };
  }

  if (existing.is_locked) {
    return {
      error:
        'This quote was accepted and cannot be edited here. Use “Create new version” on the quote page to draft a follow-up quote.',
    };
  }

  const priorStatus = existing.status as Database['public']['Enums']['quote_status'];

  if (!customerRaw) {
    return { error: 'A customer is required on every quote.' };
  }
  const okCust = await assertCustomerInTenant(admin, membership.tenantId, customerRaw);
  if (!okCust) return { error: 'Customer not found in this workspace.' };
  const customerId = customerRaw;

  let propertyId: string | null = null;
  if (propertyRaw) {
    const ok = await assertPropertyForCustomer(admin, membership.tenantId, customerId, propertyRaw);
    if (!ok) return { error: 'Service location does not belong to this customer.' };
    propertyId = propertyRaw;
  }

  const fromWizard = formData.has('scope_template_id');
  const structured = fromWizard
    ? parseQuoteWizardStructuredFromForm(formData, defaultPropertyKind(capabilities))
    : null;
  if (structured) applySegmentToPropertySnapshot(capabilities, structured.propertySnapshot);

  const propertyFacts = await propertyFactsForQuote(admin, membership.tenantId, propertyId);
  const locationKindPlan = planQuoteLocationKind({
    capabilities,
    savedKind: propertyFacts.kind,
    locationLabel: propertyFacts.label,
    postedCorrection: String(formData.get('correct_location_property_kind') ?? ''),
  });
  if (!locationKindPlan.ok) return { error: locationKindPlan.error };
  const previousKind = (existing.job_type as CustomerPropertyKind | null) ?? null;
  const nextKind = savedQuoteJobType({
    locationKind: locationKindPlan.resultingKind,
    formKind: structured?.jobType ?? null,
    storedKind: previousKind,
  });
  if (nextKind && !locationKindPlan.resultingKind) {
    const kindError = propertyKindWriteError(capabilities, nextKind, previousKind);
    if (kindError) return { error: kindError };
  }

  const parsedLines = parseQuoteLineItemsFromForm(formData, {
    allowPerSqft: capabilities.sqftBids,
    propertyKind: nextKind,
    defaultSqft: capabilities.showSqft
      ? (structured?.propertySnapshot.sqft ?? propertyFacts.sqft)
      : null,
  });
  if (!parsedLines.ok) {
    return { error: parsedLines.error };
  }

  const enrichedLines = await enrichParsedQuoteLines(
    admin,
    membership.tenantId,
    nextKind,
    parsedLines.lines,
  );
  if ('error' in enrichedLines) {
    return { error: enrichedLines.error };
  }
  const quoteLines = enrichedLines.lines;

  const pricing = parseQuoteHeaderPricingFromForm(formData);
  if (!pricing.ok) return { error: pricing.error };

  const headerParsed = parseOptionalDollarsToCents(amountRaw);
  if (!headerParsed.ok) return { error: headerParsed.error };
  const headerSubtotal = quoteLines.length > 0 ? null : headerParsed.cents;

  const priced = await computeQuotePricingWithPromotions(admin, {
    tenantId: membership.tenantId,
    customerId,
    quoteId,
    lines: quoteLines.map((l) => ({
      amount_cents: l.amount_cents,
      line_discount_kind: l.line_discount_kind,
      line_discount_value: l.line_discount_value,
    })),
    header_subtotal_cents: headerSubtotal,
    tax_mode: pricing.tax_mode,
    tax_rate_bps: pricing.tax_rate_bps,
    manualPricing: {
      quote_discount_kind: pricing.quote_discount_kind,
      quote_discount_value: pricing.quote_discount_value,
    },
    rawPromoCode: '',
    rawWalletCreditDollars: '',
  });
  if (!priced.ok) return { error: priced.error };

  const amountCents = priced.amountCents;
  const quoteDiscountKind = priced.promotionFields.quote_discount_kind;
  const quoteDiscountValue = priced.promotionFields.quote_discount_value;

  if (status === 'sent' && priorStatus !== 'sent') {
    const consultationGate = await assertCustomerEligibleForQuoteSend(
      admin,
      membership.tenantId,
      customerId,
      propertyRaw || null,
    );
    if (!consultationGate.ok) {
      return {
        error: consultationGate.error,
        schedulePath: consultationGate.schedulePath,
      };
    }
  }

  const validUntil = parseOptionalDateIso(validUntilRaw);

  const linePayload = linePayloadFromParsed(quoteLines);
  const crewSize = parseRequiredCrewSize(formData.get('required_crew_size'));
  if (!crewSize.ok) return { error: crewSize.error };

  const notesToSave = (structured?.customerNotes ?? notes) || null;
  const scopeSnapshot = structured?.scopeSnapshot ?? existing.scope_snapshot;
  const propertySnapshot = structured?.propertySnapshot ?? existing.property_snapshot;
  const internalNotes = structured?.internalNotes ?? existing.internal_notes;
  const createsVersion = pendingQuoteEditCreatesVersion(priorStatus, status);

  let savedQuoteId = quoteId;
  if (createsVersion) {
    const revised = await insertPendingQuoteRevision(admin, {
      tenantId: membership.tenantId,
      priorQuoteId: quoteId,
      quoteGroupId: existing.quote_group_id,
      currentVersion: existing.version_number,
      customerId,
      propertyId,
      title,
      status,
      amountCents,
      currency: existing.currency,
      notes: notesToSave,
      validUntil,
      taxMode: pricing.tax_mode,
      taxRateBps: pricing.tax_rate_bps,
      quoteDiscountKind,
      quoteDiscountValue,
      jobType: nextKind,
      scopeSnapshot,
      propertySnapshot,
      internalNotes,
      requiredCrewSize: crewSize.size,
    });
    if (!revised.ok) return { error: revised.error };
    savedQuoteId = revised.quoteId;
  }

  const rpc = await admin.rpc('tenant_quote_save_with_line_items', {
    p_quote_id: savedQuoteId,
    p_tenant_id: membership.tenantId,
    p_title: title,
    p_status: status,
    p_customer_id: customerId,
    p_property_id: propertyId,
    p_amount_cents: amountCents,
    p_notes: notesToSave,
    p_valid_until: validUntil,
    p_tax_mode: pricing.tax_mode,
    p_tax_rate_bps: pricing.tax_rate_bps,
    p_quote_discount_kind: quoteDiscountKind,
    p_quote_discount_value: quoteDiscountValue,
    p_line_items: linePayload,
    p_job_type: nextKind,
    p_scope_snapshot: scopeSnapshot,
    p_property_snapshot: propertySnapshot,
    p_internal_notes: internalNotes,
  });

  if (rpc.error) {
    if (createsVersion) {
      await deleteQuoteRevision(admin, membership.tenantId, savedQuoteId);
    }
    if (rpc.error.message?.includes('QUOTE_LOCKED')) {
      return {
        error:
          'This quote was accepted and cannot be edited. Use “Create new version” on the quote page to draft a follow-up quote.',
      };
    }
    if (rpc.error.message?.includes('QUOTE_SUPERSEDED')) {
      return {
        error:
          'This quote was replaced by a newer version. Open the latest version from version history.',
      };
    }
    if (rpc.error.message?.includes('QUOTE_EXPIRED_IMMUTABLE')) {
      return {
        error:
          'This quote has expired and cannot be edited. Create a new version from the quote thread if you need updated terms.',
      };
    }
    return { error: rpc.error.message };
  }

  const kindSaved = await writeLocationKindAfterQuoteSave(
    admin,
    membership.tenantId,
    propertyId,
    locationKindPlan.kindToWrite,
  );
  if (!kindSaved.ok) {
    if (createsVersion) {
      await deleteQuoteRevision(admin, membership.tenantId, savedQuoteId);
    }
    return { error: kindSaved.error };
  }

  await applyQuoteStatusAndStage(admin, membership.tenantId, savedQuoteId, status);

  const crewSaved = await persistQuotedCrewSize(
    admin,
    membership.tenantId,
    savedQuoteId,
    propertyId,
    crewSize.size,
  );
  if (!crewSaved.ok) {
    if (createsVersion) {
      await deleteQuoteRevision(admin, membership.tenantId, savedQuoteId);
    }
    return { error: crewSaved.error };
  }

  await saveQuotePromotionSideEffects(admin, {
    tenantId: membership.tenantId,
    quoteId: savedQuoteId,
    customerId,
    promotionFields: priced.promotionFields,
    quoteDiscountCents: priced.totalsBeforeWallet.quote_discount_cents,
  });

  if (createsVersion) {
    const superseded = await markQuoteSuperseded(admin, {
      tenantId: membership.tenantId,
      priorQuoteId: quoteId,
      newQuoteId: savedQuoteId,
    });
    if (!superseded.ok) {
      await deleteQuoteRevision(admin, membership.tenantId, savedQuoteId);
      return { error: superseded.error };
    }
  }

  let revisionNotifyNotice: string | undefined;
  if (createsVersion && status === 'sent') {
    const delivered = await resendQuoteDelivery(admin, {
      tenantId: membership.tenantId,
      quoteId: savedQuoteId,
      quoteTitle: title,
      customerId,
    });
    revisionNotifyNotice = pendingQuoteRevisionNotifyNotice(delivered);
  } else if (priorStatus !== 'sent' && status === 'sent') {
    await sendQuoteNotificationEmail(admin, 'quote_sent', {
      tenantId: membership.tenantId,
      quoteId: savedQuoteId,
      quoteTitle: title,
      customerId,
    });
    await sendQuoteNotificationSms(admin, 'quote_sent', {
      tenantId: membership.tenantId,
      quoteId: savedQuoteId,
      quoteTitle: title,
      customerId,
    });
    await emitQuoteWebhookEvent(admin, 'quote.sent', {
      tenantId: membership.tenantId,
      quoteId: savedQuoteId,
      quoteTitle: title,
      customerId,
      status: 'sent',
    });
  }

  revalidatePath('/tenant/quotes', 'page');
  revalidatePath(`/tenant/quotes/${quoteId}`, 'page');
  revalidatePath(`/tenant/quotes/${savedQuoteId}`, 'page');
  revalidatePath('/tenant/schedule', 'page');
  revalidatePath(`/tenant/customers/${customerId}`, 'page');
  if (priorStatus === 'sent' || status === 'sent') {
    invalidateCustomerQuoteBadge(customerId);
  }

  const quoteSnapshot = await loadQuoteEditSnapshot(admin, membership.tenantId, savedQuoteId);
  if (!quoteSnapshot) {
    return { error: 'Quote saved but could not reload the latest details.' };
  }

  return { success: true, quoteSnapshot, warning: revisionNotifyNotice };
}

export interface AmendmentFormState {
  error?: string;
  quoteId?: string;
}

export async function createTenantQuoteAmendment(
  _prev: AmendmentFormState,
  formData: FormData,
): Promise<AmendmentFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const priorQuoteId = String(formData.get('prior_quote_id') ?? '').trim();
  const reason = String(formData.get('version_reason') ?? '').trim();

  if (!slug || !priorQuoteId) {
    return { error: 'Missing workspace or quote.' };
  }
  if (reason.length < 5) {
    return { error: 'Enter a short reason for this new version (at least 5 characters).' };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${priorQuoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return { error: permissionDeniedMessage(error) ?? 'You cannot amend quotes.' };
  }

  const { data: prior, error: priorErr } = await admin
    .from('tenant_quotes')
    .select(
      'id, tenant_id, customer_id, property_id, title, status, amount_cents, currency, notes, valid_until, quote_group_id, version_number, is_locked, superseded_by_quote_id, tax_mode, tax_rate_bps, quote_discount_kind, quote_discount_value, job_type, scope_snapshot, property_snapshot, internal_notes, required_crew_size',
    )
    .eq('id', priorQuoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (priorErr || !prior) {
    return { error: 'Quote not found in this workspace.' };
  }
  if (!prior.is_locked || prior.status !== 'accepted') {
    return { error: 'New versions can only be created from an accepted quote.' };
  }
  if (prior.superseded_by_quote_id) {
    return {
      error: 'This version was already superseded. Open the latest version from version history.',
    };
  }

  const { data: topRow } = await admin
    .from('tenant_quotes')
    .select('version_number')
    .eq('quote_group_id', prior.quote_group_id)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextVersion = (topRow?.version_number ?? prior.version_number) + 1;

  const draftStageId = await resolvePipelineStageIdForStatus(admin, membership.tenantId, 'draft');
  if (!draftStageId) {
    return { error: 'Quote pipeline is not configured for this workspace.' };
  }

  const { data: inserted, error: insErr } = await admin
    .from('tenant_quotes')
    .insert({
      tenant_id: membership.tenantId,
      customer_id: prior.customer_id,
      property_id: prior.property_id,
      title: prior.title,
      status: 'draft',
      pipeline_stage_id: draftStageId,
      amount_cents: prior.amount_cents,
      currency: prior.currency,
      tax_mode: prior.tax_mode,
      tax_rate_bps: prior.tax_rate_bps,
      quote_discount_kind: prior.quote_discount_kind,
      quote_discount_value: prior.quote_discount_value,
      job_type: prior.job_type,
      scope_snapshot: prior.scope_snapshot,
      property_snapshot: prior.property_snapshot,
      internal_notes: prior.internal_notes,
      required_crew_size: prior.required_crew_size,
      notes: prior.notes,
      valid_until: prior.valid_until,
      quote_group_id: prior.quote_group_id,
      version_number: nextVersion,
      supersedes_quote_id: priorQuoteId,
      version_reason: reason,
    })
    .select('id')
    .single();

  if (insErr || !inserted) {
    return { error: insErr?.message ?? 'Could not create new version.' };
  }

  const newId = inserted.id as string;

  const { data: lineRows } = await admin
    .from('tenant_quote_line_items')
    .select(
      'sort_order, service_label, frequency, frequency_detail, amount_cents, line_discount_kind, line_discount_value, pricing_method, estimated_hours, sqft_rate_cents, billable_sqft, bid_visits, bid_period, production_sqft_per_hour',
    )
    .eq('quote_id', priorQuoteId)
    .order('sort_order', { ascending: true });

  if (lineRows && lineRows.length > 0) {
    const copy = lineRows.map((l) => ({
      quote_id: newId,
      sort_order: l.sort_order,
      service_label: l.service_label,
      frequency: l.frequency,
      frequency_detail: l.frequency_detail,
      amount_cents: l.amount_cents,
      line_discount_kind: l.line_discount_kind,
      line_discount_value: l.line_discount_value,
      pricing_method: l.pricing_method,
      estimated_hours: l.estimated_hours,
      sqft_rate_cents: l.sqft_rate_cents,
      billable_sqft: l.billable_sqft,
      bid_visits: l.bid_visits,
      bid_period: l.bid_period,
      production_sqft_per_hour: l.production_sqft_per_hour,
    }));
    const liErr = await admin.from('tenant_quote_line_items').insert(copy);
    if (liErr.error) {
      await admin
        .from('tenant_quotes')
        .delete()
        .eq('id', newId)
        .eq('tenant_id', membership.tenantId);
      return { error: liErr.error.message };
    }
  }

  const sup = await admin
    .from('tenant_quotes')
    .update({ superseded_by_quote_id: newId })
    .eq('id', priorQuoteId)
    .eq('tenant_id', membership.tenantId);

  if (sup.error) {
    await admin.from('tenant_quote_line_items').delete().eq('quote_id', newId);
    await admin.from('tenant_quotes').delete().eq('id', newId).eq('tenant_id', membership.tenantId);
    return { error: sup.error.message };
  }

  revalidatePath('/tenant/quotes', 'page');
  revalidatePath(`/tenant/quotes/${priorQuoteId}`, 'page');
  return { quoteId: newId };
}

export interface RetryAutoScheduleState {
  error?: string;
  success?: boolean;
  createdCount?: number;
}

export async function retryQuoteAutoSchedule(
  _prev: RetryAutoScheduleState,
  formData: FormData,
): Promise<RetryAutoScheduleState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const quoteId = String(formData.get('quote_id') ?? '').trim();

  if (!slug || !quoteId) {
    return { error: 'Missing workspace or quote.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/quotes/${quoteId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  try {
    assertPermission(permissions, 'quotes.manage');
  } catch (error) {
    return { error: permissionDeniedMessage(error) ?? 'You cannot retry auto-schedule.' };
  }

  const { data: quote, error: quoteErr } = await admin
    .from('tenant_quotes')
    .select('id, customer_id, title, status')
    .eq('id', quoteId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (quoteErr || !quote) {
    return { error: 'Quote not found.' };
  }

  if (quote.status !== 'accepted') {
    return { error: 'Auto-schedule can only run on accepted quotes.' };
  }

  if (!quote.customer_id) {
    return { error: autoScheduleSkippedMessage('missing_customer') };
  }

  const ops = await loadTenantOperationalSettings(admin, membership.tenantId);
  if (!isTenantAutoScheduleEnabled(ops.acceptedQuoteScheduleMode)) {
    return { error: autoScheduleSkippedMessage('auto_schedule_disabled') };
  }

  const result = await ensureAutoScheduledVisitForAcceptedQuote(admin, {
    tenantId: membership.tenantId,
    quoteId,
    customerId: quote.customer_id,
    quoteTitle: (quote.title as string) ?? 'Quote',
  });

  if (result.skippedReason) {
    console.error('[retryQuoteAutoSchedule] skipped:', result.skippedReason, { quoteId });
    return { error: autoScheduleSkippedMessage(result.skippedReason) };
  }

  revalidatePath('/schedule', 'page');
  revalidatePath('/tenant/schedule', 'page');
  revalidatePath('/quotes', 'page');
  revalidatePath(`/quotes/${quoteId}`, 'page');

  return {
    success: true,
    createdCount: result.createdCount ?? 0,
  };
}
