'use server';

import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import type { TenantRole } from '@/lib/auth/types';
import type { Database } from '@/lib/supabase/database.types';
import {
  canCheckInToVisit,
  canCompleteVisit,
  canManageScheduledVisit,
  isVisitAssignee,
} from '@/lib/schedule/visitFieldWork';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { applyVisitCompletionBilling } from '@/lib/billing/completeVisitWithBilling';
import {
  claimVisitCompletion,
  releaseVisitCompletionClaim,
} from '@/lib/visits/claimVisitCompletion';
import { previewVisitCoverage } from '@/lib/billing/applySubscriptionCoverage';
import { parseCentsFromDollars } from '@/lib/billing/parseMoney';
import { parseVisitTipCents } from '@/lib/visits/visitTip';
import {
  billedCentsAfterExtraSelection,
  extrasIncludedInJobPrice,
  invoiceLineItemsForCompletion,
  loadVisitQuoteExtraServices,
  parseSelectedExtraServiceIds,
} from '@/lib/visits/visitExtraServices';
import {
  parseCompletionPaymentAmountCents,
  parseCompletionPaymentMethod,
  parseCompletionPaymentReference,
} from '@/lib/visits/visitCompletionPayment';
import { resolveExpectedAmountCentsSync } from '@/lib/billing/resolveVisitExpectedAmount';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import type { Json } from '@/lib/supabase/database.types';
import { emitVisitWebhookEvent } from '@/lib/integrations/emitVisitWebhook';
import {
  assertFeatureEnabled,
  isFeatureEnabled,
  resolveTenantPlanTier,
} from '@/lib/billing/entitlements';
import { featureGateErrorMessage } from '@/lib/billing/tenantFeatureGate';
import { saveVisitProofPhotosFromForm } from '@/lib/visits/visitProofPhotos';
import type { VisitDetailPatch } from '@/lib/tenant/visitDetailPatch';
import { plainVisitActionError } from '@/lib/schedule/plainVisitActionError';
import { buildCreateQuotePath } from '@/lib/tenant/customerConsultation';
import {
  FIELD_EMPLOYEE_VISIT_DROPPED_COOKIE,
  fieldEmployeeVisitDroppedCookieSecure,
  fieldEmployeeHomePath,
  fieldEmployeeVisitDroppedPath,
  isFieldEmployeeRole,
} from '@/lib/tenant/fieldEmployeeAccess';
import {
  checkInLocationUpdateFields,
  parseCheckInLocationFromFormData,
} from '@/lib/schedule/checkInLocation';
import { notifyOfficeOfCleanerVisitDrop } from '@/lib/email/timeOffNotifications';
import { maybeSendVisitOnMyWayEmail } from '@/lib/email/visitOnMyWayEmail';
import { maybeSendVisitReviewRequestEmail } from '@/lib/email/visitReviewRequestEmail';
import { maybeSendVisitSummaryEmail } from '@/lib/email/visitSummaryEmail';
import {
  mergeConsultationNotesIntoSiteNotes,
  sanitizeConsultationNotes,
} from '@/lib/visits/consultationNotes';
import {
  consultationIntakeErrors,
  consultationUsesCommercialFields,
  formatConsultationIntakeSummary,
  parseConsultationIntakeForm,
  parseStoredConsultationIntake,
} from '@/lib/visits/consultationIntake';
import { loadConsultationRequiredFields } from '@/lib/tenant/customerConsultation';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { defaultPropertyKindForTenant } from '@/lib/tenant/loadTenantServiceSegment';

export interface VisitFieldActionState {
  error?: string;
  success?: string;
  visitPatch?: VisitDetailPatch;
  invoiceId?: string | null;
  /** Client navigates here. A server `redirect()` from this action crashes the visit page. */
  redirectTo?: string;
}

async function consultationPropertyKind(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  propertyId: string | null,
): Promise<CustomerPropertyKind> {
  if (propertyId) {
    const { data: property } = await admin
      .from('tenant_customer_properties')
      .select('property_kind')
      .eq('id', propertyId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (property?.property_kind) return property.property_kind;
  }
  return defaultPropertyKindForTenant(admin, tenantId);
}

async function loadVisitForActor(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  visitId: string,
) {
  const { data: visit, error } = await admin
    .from('tenant_scheduled_visits')
    .select(
      'id, status, checked_in_at, checked_in_by_user_id, completed_at, completion_invoice_id, customer_id, property_id, quote_id, quote_line_item_id, expected_amount_cents, title, visit_purpose, notes, consultation_intake',
    )
    .eq('id', visitId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error || !visit)
    return { error: 'Visit not found.' as const, visit: null, assigneeIds: [] as string[] };

  const { data: assignees } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('user_id')
    .eq('visit_id', visitId);

  return {
    error: null,
    visit,
    assigneeIds: (assignees ?? []).map((a) => a.user_id),
  };
}

function revalidateVisitPaths(visitId: string) {
  revalidatePath('/schedule');
  revalidatePath(`/schedule/${visitId}`);
  revalidatePath('/billing/invoices');
  revalidatePath('/dashboard');
}

export async function notifyCustomerOnOurWayAction(
  _prev: VisitFieldActionState,
  formData: FormData,
): Promise<VisitFieldActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  if (!slug || !visitId) return { error: 'Missing visit.' };

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const loaded = await loadVisitForActor(admin, membership.tenantId, visitId);
  if (loaded.error || !loaded.visit) return { error: loaded.error ?? 'Visit not found.' };

  const actorRole = membership.role as TenantRole;
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (
    !canCheckInToVisit({
      status: loaded.visit.status,
      checkedInAt: loaded.visit.checked_in_at,
      actorUserId: auth.user.id,
      assigneeUserIds: loaded.assigneeIds,
      actorRole,
      permissions,
    })
  ) {
    return { error: 'You cannot notify the customer for this visit.' };
  }

  const result = await maybeSendVisitOnMyWayEmail(admin, {
    tenantId: membership.tenantId,
    visitId,
    customerId: loaded.visit.customer_id,
  });

  if (!result.sent) {
    if (result.reason === 'already_sent') {
      return { success: 'The customer was already notified that you are on the way.' };
    }
    if (result.reason === 'no_email') {
      return { error: 'This customer does not have an email on file.' };
    }
    if (result.reason === 'disabled' || result.reason === 'plan') {
      return { error: 'On our way emails are turned off for this workspace.' };
    }
    if (result.reason === 'not_configured') {
      return { error: 'Email is not set up for this workspace yet.' };
    }
    return { error: 'Could not send the on our way email. Try again.' };
  }

  revalidateVisitPaths(visitId);
  return { success: 'Customer notified that you are on the way.' };
}

/** Assigned field employee leaves the crew. The visit stays scheduled. Mail cannot undo the drop. */
export async function dropAssignedVisitAction(
  _prev: VisitFieldActionState,
  formData: FormData,
): Promise<VisitFieldActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  if (!slug || !visitId) return { error: 'Missing visit.' };

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  if (!isFieldEmployeeRole(membership.role as TenantRole)) {
    return { error: 'Only the assigned cleaner can drop this visit.' };
  }
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const loaded = await loadVisitForActor(admin, membership.tenantId, visitId);
  if (loaded.error || !loaded.visit) return { error: loaded.error ?? 'Visit not found.' };
  if (loaded.visit.status !== 'scheduled' || loaded.visit.checked_in_at) {
    return { error: 'This visit can no longer be dropped.' };
  }
  if (!isVisitAssignee(loaded.assigneeIds, auth.user.id)) {
    return { error: 'Only the assigned cleaner can drop this visit.' };
  }

  const { error: deleteError } = await admin
    .from('tenant_scheduled_visit_assignees')
    .delete()
    .eq('visit_id', visitId)
    .eq('user_id', auth.user.id);
  if (deleteError) return { error: deleteError.message };

  const { data: remaining, error: remainingError } = await admin
    .from('tenant_scheduled_visit_assignees')
    .select('user_id')
    .eq('visit_id', visitId);
  if (!remainingError && (remaining ?? []).length === 0) {
    await admin
      .from('tenant_scheduled_visits')
      .update({
        staffing_status: 'needs_staffing',
        updated_at: new Date().toISOString(),
      })
      .eq('id', visitId)
      .eq('tenant_id', membership.tenantId);
  }

  try {
    await notifyOfficeOfCleanerVisitDrop(admin, {
      tenantId: membership.tenantId,
      visitId,
      cleanerUserId: auth.user.id,
    });
  } catch (emailError) {
    console.error(
      '[cleanerVisitDrop] email failed:',
      emailError instanceof Error ? emailError.message : 'unknown',
    );
  }

  // Do not revalidate this visit. That refresh hits the "no longer assigned"
  // guard and replaces the drop redirect with /schedule?employee=me&access=visit.
  const jar = await cookies();
  const headerList = await headers();
  jar.set(FIELD_EMPLOYEE_VISIT_DROPPED_COOKIE, visitId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: fieldEmployeeVisitDroppedCookieSecure({
      nodeEnv: process.env.NODE_ENV,
      appEnv: process.env.NEXT_PUBLIC_APP_ENV,
      forwardedProto: headerList.get('x-forwarded-proto'),
    }),
    path: '/',
    maxAge: 30,
  });
  revalidatePath('/schedule');
  redirect(fieldEmployeeVisitDroppedPath());
}

export async function saveConsultationIntakeAction(
  _prev: VisitFieldActionState,
  formData: FormData,
): Promise<VisitFieldActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  if (!slug || !visitId) return { error: 'Missing visit.' };

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const loaded = await loadVisitForActor(admin, membership.tenantId, visitId);
  if (loaded.error || !loaded.visit) return { error: loaded.error ?? 'Visit not found.' };
  if (loaded.visit.visit_purpose !== 'consultation') {
    return { error: 'This visit is not a consultation.' };
  }
  if (loaded.visit.status === 'cancelled') {
    return { error: 'This consultation was cancelled.' };
  }

  const actorRole = membership.role as TenantRole;
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canEdit =
    canManageScheduledVisit(actorRole, permissions) ||
    isVisitAssignee(loaded.assigneeIds, auth.user.id);
  if (!canEdit) return { error: 'You cannot update this consultation.' };

  const propertyKind = await consultationPropertyKind(
    admin,
    membership.tenantId,
    loaded.visit.property_id,
  );

  const intake = parseConsultationIntakeForm(formData, propertyKind);
  const requiredFields = await loadConsultationRequiredFields(admin, membership.tenantId);
  const errors = consultationIntakeErrors(intake, requiredFields);
  if (errors.length > 0) return { error: errors[0] };

  const now = new Date().toISOString();
  const { error: updateError } = await admin
    .from('tenant_scheduled_visits')
    .update({
      consultation_intake: intake as unknown as Json,
      updated_at: now,
    })
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId);
  if (updateError) return { error: updateError.message };

  if (loaded.visit.property_id) {
    const propertyPatch: Database['public']['Tables']['tenant_customer_properties']['Update'] = {};
    if (intake.sqft != null) propertyPatch.sqft = intake.sqft;
    if (intake.crewHeadcount != null && intake.crewHeadcount >= 1 && intake.crewHeadcount <= 8) {
      propertyPatch.required_crew_size = intake.crewHeadcount;
    }
    if (consultationUsesCommercialFields(propertyKind)) {
      if (intake.storiesOrSuites != null) propertyPatch.stories = intake.storiesOrSuites;
    } else {
      if (intake.bedrooms != null) propertyPatch.bedrooms = intake.bedrooms;
      if (intake.bathrooms != null) propertyPatch.bathrooms = intake.bathrooms;
      if (intake.stories != null) propertyPatch.stories = intake.stories;
    }
    if (Object.keys(propertyPatch).length > 0) {
      await admin
        .from('tenant_customer_properties')
        .update(propertyPatch)
        .eq('id', loaded.visit.property_id)
        .eq('tenant_id', membership.tenantId);
    }
  }

  revalidateVisitPaths(visitId);
  revalidatePath(`/customers/${loaded.visit.customer_id}`);
  return { success: 'Consultation details saved.' };
}

export async function checkInToVisitAction(
  _prev: VisitFieldActionState,
  formData: FormData,
): Promise<VisitFieldActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  if (!slug || !visitId) return { error: 'Missing visit.' };

  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const loaded = await loadVisitForActor(admin, membership.tenantId, visitId);
  if (loaded.error || !loaded.visit) return { error: loaded.error ?? 'Visit not found.' };

  const actorRole = membership.role as TenantRole;
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (
    !canCheckInToVisit({
      status: loaded.visit.status,
      checkedInAt: loaded.visit.checked_in_at,
      actorUserId: auth.user.id,
      assigneeUserIds: loaded.assigneeIds,
      actorRole,
      permissions,
    })
  ) {
    return { error: 'You cannot check in to this visit.' };
  }

  const now = new Date().toISOString();
  const tier = await resolveTenantPlanTier(admin, membership.tenantId);
  const locationUpdate = isFeatureEnabled(tier, 'gpsVerifiedCheckIn')
    ? (() => {
        const parsed = parseCheckInLocationFromFormData(formData);
        return parsed ? checkInLocationUpdateFields(parsed) : null;
      })()
    : null;

  const { error: upErr } = await admin
    .from('tenant_scheduled_visits')
    .update({
      checked_in_at: now,
      checked_in_by_user_id: auth.user.id,
      updated_at: now,
      ...(locationUpdate ?? {}),
    })
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId);
  if (upErr) {
    return { error: plainVisitActionError(upErr.message, 'Could not check in. Try again.') };
  }

  revalidateVisitPaths(visitId);
  return {
    success:
      locationUpdate?.check_in_location_status === 'captured'
        ? 'Checked in at property with location proof.'
        : 'Checked in at property.',
    visitPatch: {
      checkedInAt: now,
      ...(locationUpdate
        ? {
            checkInLat: locationUpdate.check_in_lat,
            checkInLng: locationUpdate.check_in_lng,
            checkInAccuracyM: locationUpdate.check_in_accuracy_m,
            checkInLocationStatus: locationUpdate.check_in_location_status,
          }
        : {}),
    },
  };
}

export async function completeVisitWithPaymentAction(
  _prev: VisitFieldActionState,
  formData: FormData,
): Promise<VisitFieldActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const visitId = String(formData.get('visit_id') ?? '').trim();
  const paymentCollectedRaw = String(formData.get('payment_collected') ?? '').trim();
  const collectedMethodRaw = String(formData.get('collected_method') ?? '').trim();
  const checkNumber = String(formData.get('check_number') ?? '').trim();
  const paymentReferenceRaw = String(
    formData.get('payment_reference') ?? formData.get('check_number') ?? '',
  ).trim();
  const amountDollars = String(formData.get('amount_dollars') ?? '').trim();
  const extrasSubmitted = String(formData.get('extra_services_present') ?? '') === '1';
  const selectedExtraIds = formData
    .getAll('applied_extra_service_id')
    .map((value) => String(value));
  const notesFromForm = sanitizeConsultationNotes(String(formData.get('notes') ?? ''));
  const tip = parseVisitTipCents(String(formData.get('tip_dollars') ?? ''));
  if ('error' in tip) return { error: tip.error };
  const tipCents = tip.cents;

  if (!slug || !visitId) return { error: 'Missing visit.' };

  const addonCents = parseCentsFromDollars(String(formData.get('addon_dollars') ?? ''));
  const membership = await requireTenantPortalAccess(slug, `/schedule/${visitId}`);
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };
  const admin = createAdminClient();

  const preview = await previewVisitCoverage(admin, membership.tenantId, visitId);
  const includedInPlan =
    preview?.kind === 'covered' || preview?.kind === 'waiting' || preview?.kind === 'makeup';
  if (!includedInPlan && paymentCollectedRaw !== 'yes' && paymentCollectedRaw !== 'no') {
    return { error: 'Select whether payment was collected.' };
  }

  const paymentCollected = paymentCollectedRaw === 'yes';
  const collectedMethod = parseCompletionPaymentMethod(collectedMethodRaw) ?? undefined;

  const loaded = await loadVisitForActor(admin, membership.tenantId, visitId);
  if (loaded.error || !loaded.visit) return { error: loaded.error ?? 'Visit not found.' };

  const actorRole = membership.role as TenantRole;
  const permissions = await resolveMembershipPermissions(admin, membership);
  const permissionStatus = loaded.visit.status === 'completed' ? 'scheduled' : loaded.visit.status;
  if (
    !canCompleteVisit({
      status: permissionStatus,
      checkedInAt: loaded.visit.checked_in_at,
      actorUserId: auth.user.id,
      assigneeUserIds: loaded.assigneeIds,
      actorRole,
      permissions,
    })
  ) {
    if (
      loaded.visit.status === 'scheduled' &&
      isVisitAssignee(loaded.assigneeIds, auth.user.id) &&
      !loaded.visit.checked_in_at
    ) {
      return { error: 'Check in at the property before completing this job.' };
    }
    return { error: 'You cannot complete this visit.' };
  }

  if (loaded.visit.status === 'completed') {
    return {
      success: 'This job is already complete.',
      invoiceId: loaded.visit.completion_invoice_id ?? null,
      visitPatch: {
        status: 'completed',
        checkedInAt: loaded.visit.checked_in_at,
        completedAt: loaded.visit.completed_at ?? loaded.visit.checked_in_at,
        completionInvoiceId: loaded.visit.completion_invoice_id ?? null,
      },
    };
  }

  const consultationCompleteEarly = loaded.visit.visit_purpose === 'consultation';
  let billedAmountCents: number | null = null;
  let appliedExtras: Json | null = null;
  let invoiceLineItems: ReturnType<typeof invoiceLineItemsForCompletion> | undefined;
  let paymentReference: string | null = null;

  if (!consultationCompleteEarly && !includedInPlan) {
    const loadedExtras = await loadVisitQuoteExtraServices(admin, {
      tenantId: membership.tenantId,
      quoteId: loaded.visit.quote_id,
      quoteLineItemId: loaded.visit.quote_line_item_id,
    });
    const parsedExtras = parseSelectedExtraServiceIds(
      selectedExtraIds,
      loadedExtras.extraServices,
      extrasSubmitted,
    );
    if ('error' in parsedExtras) return { error: parsedExtras.error };

    const jobPriceCents = resolveExpectedAmountCentsSync({
      expectedAmountCents: loaded.visit.expected_amount_cents,
      quoteAmountCents: loadedExtras.quote?.amount_cents ?? null,
    });
    if (jobPriceCents != null) {
      const extrasIncluded = extrasIncludedInJobPrice({
        jobPriceCents,
        extraServices: loadedExtras.extraServices,
        quoteAmountCents: loadedExtras.quote?.amount_cents ?? null,
        primaryLineAmountCents: loadedExtras.primaryLineAmountCents,
      });
      const billed = billedCentsAfterExtraSelection({
        jobPriceCents,
        extraServices: loadedExtras.extraServices,
        selectedIds: parsedExtras.ids,
        extrasIncluded,
        quote: loadedExtras.quote,
        lines: loadedExtras.lines,
      });
      if ('error' in billed) return { error: billed.error };
      billedAmountCents = billed.billedCents;
      appliedExtras = billed.appliedExtras as unknown as Json;
      invoiceLineItems = invoiceLineItemsForCompletion({
        visitTitle: loaded.visit.title,
        billedCents: billed.billedCents,
        extraServices: loadedExtras.extraServices,
        appliedExtras: billed.appliedExtras,
        extrasIncluded,
        lines: loadedExtras.lines,
        quote: loadedExtras.quote,
      });
    }
  }

  if (!consultationCompleteEarly && !includedInPlan && paymentCollected) {
    if (!collectedMethod) return { error: 'Select how the customer paid.' };
    const parsedReference = parseCompletionPaymentReference(
      paymentReferenceRaw || checkNumber,
      collectedMethod,
    );
    if ('error' in parsedReference) return { error: parsedReference.error };
    paymentReference = parsedReference.reference;
    if (amountDollars) {
      const parsedAmount = parseCompletionPaymentAmountCents(
        amountDollars,
        billedAmountCents ?? loaded.visit.expected_amount_cents ?? 0,
      );
      if ('error' in parsedAmount) return { error: parsedAmount.error };
    }
  }

  const claimNow = new Date().toISOString();
  const claim = await claimVisitCompletion(admin, {
    tenantId: membership.tenantId,
    visitId,
    completedAt: claimNow,
    actorUserId: auth.user.id,
  });
  if (claim.error) {
    return {
      error: plainVisitActionError(claim.error, 'Could not mark this job complete. Try again.'),
    };
  }
  if (!claim.claimed) {
    return {
      success: 'This job is already complete.',
      invoiceId: loaded.visit.completion_invoice_id ?? null,
      visitPatch: {
        status: 'completed',
        checkedInAt: loaded.visit.checked_in_at,
        completedAt: loaded.visit.completed_at ?? loaded.visit.checked_in_at,
        completionInvoiceId: loaded.visit.completion_invoice_id ?? null,
      },
    };
  }

  const billing =
    loaded.visit.visit_purpose === 'consultation'
      ? {
          amountCents: null as number | null,
          collectedAmountCents: null as number | null,
          invoiceId: null as string | null,
          addonInvoiceId: null as string | null,
          emailed: false,
          coverageStatus: null,
          coverageGrantId: null,
          coverageMakeupId: null,
        }
      : await applyVisitCompletionBilling(admin, {
          tenantId: membership.tenantId,
          tenantSlug: membership.tenantSlug,
          visitId,
          customerId: loaded.visit.customer_id,
          quoteId: loaded.visit.quote_id,
          expectedAmountCents: billedAmountCents ?? loaded.visit.expected_amount_cents,
          visitTitle: loaded.visit.title,
          actorRole,
          actorUserId: auth.user.id,
          billing: {
            paymentCollected,
            collectedMethod,
            checkNumber: checkNumber || undefined,
            paymentReference: paymentReference ?? undefined,
            amountDollars,
            addonCents,
            billedAmountCents,
            lineItems: invoiceLineItems,
          },
        });

  if ('error' in billing) {
    await releaseVisitCompletionClaim(admin, {
      tenantId: membership.tenantId,
      visitId,
    });
    return {
      error: plainVisitActionError(
        billing.error,
        'Could not finish billing for this job. Try again.',
      ),
    };
  }

  const consultationComplete = loaded.visit.visit_purpose === 'consultation';
  const effectivePaymentCollected = consultationComplete ? false : paymentCollected;
  const effectiveCollectedMethod = consultationComplete
    ? null
    : paymentCollected
      ? (collectedMethod ?? null)
      : null;

  const now = new Date().toISOString();
  const tier = await resolveTenantPlanTier(admin, membership.tenantId);
  const shouldCaptureCheckInLocation =
    !loaded.visit.checked_in_at && isFeatureEnabled(tier, 'gpsVerifiedCheckIn');
  const locationUpdate = shouldCaptureCheckInLocation
    ? (() => {
        const parsed = parseCheckInLocationFromFormData(formData);
        return parsed ? checkInLocationUpdateFields(parsed) : null;
      })()
    : null;

  const storedIntake = consultationComplete
    ? parseStoredConsultationIntake(loaded.visit.consultation_intake)
    : null;
  if (consultationComplete) {
    const propertyKind = await consultationPropertyKind(
      admin,
      membership.tenantId,
      loaded.visit.property_id,
    );
    const intake = storedIntake ?? parseConsultationIntakeForm(new FormData(), propertyKind);
    const requiredFields = await loadConsultationRequiredFields(admin, membership.tenantId);
    const intakeErrors = consultationIntakeErrors(intake, requiredFields);
    if (intakeErrors.length > 0) {
      await releaseVisitCompletionClaim(admin, {
        tenantId: membership.tenantId,
        visitId,
      });
      return { error: intakeErrors[0] };
    }
  }

  const consultationNotes = consultationComplete
    ? [
        storedIntake ? formatConsultationIntakeSummary(storedIntake) : '',
        notesFromForm || sanitizeConsultationNotes(loaded.visit.notes ?? ''),
      ]
        .filter(Boolean)
        .join('\n\n')
    : null;

  const patch: Database['public']['Tables']['tenant_scheduled_visits']['Update'] = {
    status: 'completed',
    completed_at: now,
    completed_by_user_id: auth.user.id,
    updated_at: now,
    completion_payment_collected: effectivePaymentCollected,
    completion_collected_method: effectiveCollectedMethod,
    completion_check_number:
      effectivePaymentCollected && effectiveCollectedMethod === 'check'
        ? paymentReference || checkNumber || null
        : null,
    completion_collected_amount_cents: effectivePaymentCollected
      ? (billing.collectedAmountCents ?? billing.amountCents)
      : null,
    completion_invoice_id: billing.invoiceId,
    completion_applied_extras: consultationComplete ? null : appliedExtras,
    completion_payment_reference: effectivePaymentCollected ? paymentReference : null,
    ...(billedAmountCents != null ? { expected_amount_cents: billedAmountCents } : {}),
    coverage_status: billing.coverageStatus,
    coverage_grant_id: billing.coverageGrantId,
    coverage_makeup_id: billing.coverageMakeupId,
    coverage_addon_invoice_id: billing.addonInvoiceId,
    ...(consultationComplete && notesFromForm ? { notes: notesFromForm } : {}),
    ...(!loaded.visit.checked_in_at
      ? {
          checked_in_at: now,
          checked_in_by_user_id: auth.user.id,
          ...(locationUpdate ?? {}),
        }
      : {}),
  };

  const firstUpdate = await admin
    .from('tenant_scheduled_visits')
    .update(patch)
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId);
  let upErr = firstUpdate.error;
  if (
    upErr &&
    (isMissingColumnError(upErr, 'completion_applied_extras') ||
      isMissingColumnError(upErr, 'completion_payment_reference'))
  ) {
    const {
      completion_applied_extras: _extras,
      completion_payment_reference: _reference,
      ...legacyPatch
    } = patch;
    void _extras;
    void _reference;
    const retry = await admin
      .from('tenant_scheduled_visits')
      .update(legacyPatch)
      .eq('id', visitId)
      .eq('tenant_id', membership.tenantId);
    upErr = retry.error;
  }
  if (upErr) {
    await releaseVisitCompletionClaim(admin, {
      tenantId: membership.tenantId,
      visitId,
    });
    return {
      error: plainVisitActionError(upErr.message, 'Could not mark this job complete. Try again.'),
    };
  }

  if (!consultationComplete && tipCents && tipCents > 0) {
    const { error: tipError } = await admin.from('tenant_visit_tips').insert({
      tenant_id: membership.tenantId,
      visit_id: visitId,
      amount_cents: tipCents,
      source: 'completion',
      collected_by: auth.user.id,
    });
    if (tipError && tipError.code !== '23505') {
      return { error: 'Could not save the tip. The job is complete; add the tip from payroll.' };
    }
  }

  if (consultationComplete && consultationNotes && loaded.visit.property_id) {
    const { data: property } = await admin
      .from('tenant_customer_properties')
      .select('site_notes')
      .eq('id', loaded.visit.property_id)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();

    const mergedSiteNotes = mergeConsultationNotesIntoSiteNotes(
      property?.site_notes,
      consultationNotes,
      new Date(now),
    );

    if (mergedSiteNotes !== (property?.site_notes ?? '').trim()) {
      await admin
        .from('tenant_customer_properties')
        .update({ site_notes: mergedSiteNotes || null })
        .eq('id', loaded.visit.property_id)
        .eq('tenant_id', membership.tenantId);
      revalidatePath(`/customers/${loaded.visit.customer_id}`, 'page');
    }
  }

  const hasProofPhotoUpload = formData
    .getAll('proof_photos')
    .some((entry) => entry instanceof File && entry.size > 0);

  if (hasProofPhotoUpload) {
    try {
      assertFeatureEnabled(tier, 'proofOfServicePhotos');
    } catch (error) {
      return {
        error:
          featureGateErrorMessage(error) ??
          'Your plan does not include proof-of-service photos. Upgrade to continue.',
      };
    }
  }

  if (isFeatureEnabled(tier, 'proofOfServicePhotos')) {
    const photoResult = await saveVisitProofPhotosFromForm(admin, {
      tenantId: membership.tenantId,
      visitId,
      uploadedByUserId: auth.user.id,
      formData,
    });
    if (photoResult.error) {
      return { error: photoResult.error };
    }
  }

  await emitVisitWebhookEvent(admin, 'visit.completed', {
    tenantId: membership.tenantId,
    visitId,
    customerId: loaded.visit.customer_id,
    title: loaded.visit.title,
    status: 'completed',
  });

  void maybeSendVisitSummaryEmail(admin, {
    tenantId: membership.tenantId,
    visitId,
    customerId: loaded.visit.customer_id,
    visitPurpose: loaded.visit.visit_purpose,
  });

  void maybeSendVisitReviewRequestEmail(admin, {
    tenantId: membership.tenantId,
    visitId,
    customerId: loaded.visit.customer_id,
    visitPurpose: loaded.visit.visit_purpose,
    completedAt: now,
    delivery: 'completion',
  });

  revalidateVisitPaths(visitId);
  const visitPatch: VisitDetailPatch = {
    status: 'completed',
    checkedInAt: loaded.visit.checked_in_at ?? now,
    completedAt: now,
    completionPaymentCollected: effectivePaymentCollected,
    completionCollectedMethod: effectiveCollectedMethod,
    completionCollectedAmountCents: effectivePaymentCollected
      ? (billing.collectedAmountCents ?? billing.amountCents)
      : null,
    completionCheckNumber:
      effectivePaymentCollected && effectiveCollectedMethod === 'check'
        ? paymentReference || checkNumber || null
        : null,
    completionPaymentReference: effectivePaymentCollected ? paymentReference : null,
    completionAppliedExtras: consultationComplete
      ? null
      : ((appliedExtras as VisitDetailPatch['completionAppliedExtras']) ?? null),
    expectedAmountCents: billedAmountCents ?? undefined,
    completionInvoiceId: billing.invoiceId,
    ...(locationUpdate
      ? {
          checkInLat: locationUpdate.check_in_lat,
          checkInLng: locationUpdate.check_in_lng,
          checkInAccuracyM: locationUpdate.check_in_accuracy_m,
          checkInLocationStatus: locationUpdate.check_in_location_status,
        }
      : {}),
  };

  if (consultationComplete) {
    const fieldEmployee = isFieldEmployeeRole(actorRole);
    revalidateVisitPaths(visitId);
    if (!fieldEmployee) {
      revalidatePath('/quotes/new', 'page');
      revalidatePath('/customers', 'page');
    }
    return {
      success: 'Consultation marked complete.',
      visitPatch,
      redirectTo: fieldEmployee
        ? fieldEmployeeHomePath()
        : buildCreateQuotePath(loaded.visit.customer_id, loaded.visit.property_id ?? null),
    };
  }

  if ('emailWarning' in billing && billing.emailWarning) {
    return {
      success: billing.emailWarning,
      visitPatch,
      invoiceId: billing.invoiceId,
    };
  }
  if ('emailed' in billing && billing.emailed) {
    return {
      success: 'Job marked complete. Invoice emailed to the customer.',
      visitPatch,
      invoiceId: billing.invoiceId,
    };
  }
  if (paymentCollected) {
    return {
      success: 'Job marked complete. On-site payment recorded.',
      visitPatch,
      invoiceId: billing.invoiceId,
    };
  }
  return { success: 'Job marked complete.', visitPatch, invoiceId: billing.invoiceId };
}
