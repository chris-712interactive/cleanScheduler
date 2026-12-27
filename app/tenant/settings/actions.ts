'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import type { Database } from '@/lib/supabase/database.types';
import {
  parseAcceptedQuoteScheduleMode,
  parseTenantInvoiceExpectation,
  parseTenantPaymentMethodsFromForm,
  parseMessagingChannelsFromForm,
  parseQuoteNotifyFromForm,
  type MessagingChannel,
} from '@/lib/tenant/operationalSettings';
import { isFeatureEnabled, resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { loadTextingBilling } from '@/lib/billing/loadTextingBilling';
import { canUseTexting } from '@/lib/billing/tenantSubscriptionAccess';
import type { OperationalSettingsFormState } from './operationalSettingsFormState';
import type { OperationalSettingsFormSnapshot } from '@/lib/tenant/operationalSettingsFormSnapshot';
import { parseConsultationDurationMinutes } from '@/lib/tenant/consultationDuration';
import { parseConsultationRequiredFields } from '@/lib/visits/consultationIntake';

/** Form-compatible one-click enable for customer update emails. */
export async function enableCustomerUpdateEmailsFormAction(formData: FormData): Promise<void> {
  await enableCustomerUpdateEmailsAction({}, formData);
}

export async function updateTenantOperationalSettings(
  _prev: OperationalSettingsFormState,
  formData: FormData,
): Promise<OperationalSettingsFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) {
    return { error: 'Workspace is required.' };
  }

  const membership = await requireTenantPortalAccess(slug, '/settings');
  const denied = await denyUnlessMembershipPermission(membership, 'settings.operations');
  if (denied) return { error: denied };
  const admin = createAdminClient();
  const [billing, tier] = await Promise.all([
    loadTextingBilling(admin, membership.tenantId),
    resolveTenantPlanTier(admin, membership.tenantId),
  ]);
  const smsAllowed =
    isFeatureEnabled(tier, 'smsCommunication') &&
    canUseTexting(billing.status, billing.rawStripeStatus);
  const invoiceEmailAllowed = isFeatureEnabled(tier, 'invoiceReminderEmail');
  const visitEmailAllowed = isFeatureEnabled(tier, 'emailVisitReminders');
  const onMyWayEmailAllowed = isFeatureEnabled(tier, 'emailOnMyWay');
  const reviewRequestEmailAllowed = isFeatureEnabled(tier, 'emailReviewRequest');

  const methods = parseTenantPaymentMethodsFromForm(formData);
  if (!methods) {
    return { error: 'Select at least one payment method for customers.' };
  }

  const notify = parseQuoteNotifyFromForm(formData);

  const scheduleMode = parseAcceptedQuoteScheduleMode(
    String(formData.get('accepted_quote_schedule_mode') ?? ''),
  );
  const invoiceExpectation = parseTenantInvoiceExpectation(
    String(formData.get('invoice_expectation') ?? ''),
  );

  const holdDaysRaw = Number.parseInt(String(formData.get('check_reminder_hold_days') ?? ''), 10);
  const checkReminderHoldDays =
    Number.isFinite(holdDaysRaw) && holdDaysRaw >= 0 && holdDaysRaw <= 120 ? holdDaysRaw : 7;
  const checkHoldThroughDeposit = formData.get('check_hold_through_deposit') === 'on';

  const consultationDurationMinutes = parseConsultationDurationMinutes(
    String(formData.get('consultation_duration_minutes') ?? ''),
  );
  if (consultationDurationMinutes == null) {
    return { error: 'Enter a consultation length between 15 and 480 minutes.' };
  }

  const messagingChannels: MessagingChannel[] = smsAllowed
    ? parseMessagingChannelsFromForm(formData)
    : ['sms'];

  const row: Database['public']['Tables']['tenant_operational_settings']['Insert'] = {
    tenant_id: membership.tenantId,
    accepted_quote_schedule_mode: scheduleMode,
    invoice_expectation: invoiceExpectation,
    allowed_customer_payment_methods: methods,
    email_notify_quote_sent: notify.email_notify_quote_sent,
    email_notify_quote_accepted: notify.email_notify_quote_accepted,
    email_notify_quote_declined: notify.email_notify_quote_declined,
    sms_notify_quote_sent: smsAllowed ? notify.sms_notify_quote_sent : false,
    sms_notify_quote_accepted: smsAllowed ? notify.sms_notify_quote_accepted : false,
    sms_notify_quote_declined: smsAllowed ? notify.sms_notify_quote_declined : false,
    sms_notify_visit_reminder: smsAllowed ? notify.sms_notify_visit_reminder : false,
    email_notify_visit_reminder: visitEmailAllowed ? notify.email_notify_visit_reminder : false,
    email_notify_on_my_way: onMyWayEmailAllowed ? notify.email_notify_on_my_way : false,
    email_notify_review_request: reviewRequestEmailAllowed
      ? notify.email_notify_review_request
      : false,
    email_notify_visit_summary: notify.email_notify_visit_summary,
    review_request_delay_hours: reviewRequestEmailAllowed ? notify.review_request_delay_hours : 0,
    review_request_min_days_between: notify.review_request_min_days_between,
    client_ratings_enabled: notify.client_ratings_enabled,
    client_rating_low_score_threshold: notify.client_rating_low_score_threshold,
    email_notify_invoice_overdue: invoiceEmailAllowed ? notify.email_notify_invoice_overdue : false,
    sms_notify_invoice_overdue: smsAllowed ? notify.sms_notify_invoice_overdue : false,
    email_notify_customer_message: notify.email_notify_customer_message,
    email_notify_staff_reply: notify.email_notify_staff_reply,
    check_reminder_hold_days: checkReminderHoldDays,
    check_hold_through_deposit: checkHoldThroughDeposit,
    require_consultation_before_quote: formData.get('require_consultation_before_quote') === 'on',
    consultation_duration_minutes: consultationDurationMinutes,
    consultation_required_fields: parseConsultationRequiredFields(
      formData.getAll('consultation_required_fields'),
    ),
    recurring_starts_after_initial: formData.get('recurring_starts_after_initial') === 'on',
    allow_same_day_initial_recurring: formData.get('allow_same_day_initial_recurring') === 'on',
    messaging_channels: messagingChannels,
  };

  let res = await admin
    .from('tenant_operational_settings')
    .upsert(row, { onConflict: 'tenant_id' });

  if (
    res.error &&
    (isMissingColumnError(res.error, 'email_notify_visit_summary') ||
      isMissingColumnError(res.error, 'review_request_delay_hours') ||
      isMissingColumnError(res.error, 'review_request_min_days_between') ||
      isMissingColumnError(res.error, 'client_ratings_enabled') ||
      isMissingColumnError(res.error, 'client_rating_low_score_threshold'))
  ) {
    const {
      email_notify_visit_summary: omittedSummary,
      review_request_delay_hours: omittedDelay,
      review_request_min_days_between: omittedGap,
      client_ratings_enabled: omittedRatings,
      client_rating_low_score_threshold: omittedThreshold,
      ...legacy
    } = row;
    void omittedSummary;
    void omittedDelay;
    void omittedGap;
    void omittedRatings;
    void omittedThreshold;
    res = await admin
      .from('tenant_operational_settings')
      .upsert(legacy, { onConflict: 'tenant_id' });
  }

  if (res.error) {
    return { error: res.error.message };
  }

  revalidatePath('/tenant/settings', 'page');
  revalidatePath('/tenant/settings/operations', 'page');

  const settingsSnapshot: OperationalSettingsFormSnapshot = {
    accepted_quote_schedule_mode: scheduleMode,
    invoice_expectation: invoiceExpectation,
    allowed_customer_payment_methods: methods,
    email_notify_quote_sent: notify.email_notify_quote_sent,
    email_notify_quote_accepted: notify.email_notify_quote_accepted,
    email_notify_quote_declined: notify.email_notify_quote_declined,
    sms_notify_quote_sent: row.sms_notify_quote_sent ?? false,
    sms_notify_quote_accepted: row.sms_notify_quote_accepted ?? false,
    sms_notify_quote_declined: row.sms_notify_quote_declined ?? false,
    sms_notify_visit_reminder: row.sms_notify_visit_reminder ?? false,
    email_notify_visit_reminder: row.email_notify_visit_reminder ?? false,
    email_notify_on_my_way: row.email_notify_on_my_way ?? false,
    email_notify_review_request: row.email_notify_review_request ?? false,
    email_notify_visit_summary: row.email_notify_visit_summary ?? false,
    review_request_delay_hours: row.review_request_delay_hours ?? 0,
    review_request_min_days_between: row.review_request_min_days_between ?? 30,
    client_ratings_enabled: row.client_ratings_enabled ?? true,
    client_rating_low_score_threshold: row.client_rating_low_score_threshold ?? 3,
    email_notify_invoice_overdue: row.email_notify_invoice_overdue ?? false,
    sms_notify_invoice_overdue: row.sms_notify_invoice_overdue ?? false,
    email_notify_customer_message: row.email_notify_customer_message ?? true,
    email_notify_staff_reply: row.email_notify_staff_reply ?? true,
    check_reminder_hold_days: checkReminderHoldDays,
    check_hold_through_deposit: checkHoldThroughDeposit,
    require_consultation_before_quote: row.require_consultation_before_quote ?? true,
    consultation_duration_minutes: consultationDurationMinutes,
    consultation_required_fields: row.consultation_required_fields ?? [],
    recurring_starts_after_initial: row.recurring_starts_after_initial ?? true,
    allow_same_day_initial_recurring: row.allow_same_day_initial_recurring ?? false,
    messaging_channels: messagingChannels,
  };

  return { success: true, settingsSnapshot };
}

/** One-click: enable visit reminder + on-my-way + review-request email toggles. */
export async function enableCustomerUpdateEmailsAction(
  _prev: OperationalSettingsFormState,
  formData: FormData,
): Promise<OperationalSettingsFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Workspace is required.' };

  const membership = await requireTenantPortalAccess(slug, '/settings/operations');
  const denied = await denyUnlessMembershipPermission(membership, 'settings.operations');
  if (denied) return { error: denied };
  const admin = createAdminClient();
  const plan = await resolveTenantPlanTier(admin, membership.tenantId);

  const patch: Database['public']['Tables']['tenant_operational_settings']['Insert'] = {
    tenant_id: membership.tenantId,
    email_notify_visit_reminder: isFeatureEnabled(plan, 'emailVisitReminders'),
    email_notify_on_my_way: isFeatureEnabled(plan, 'emailOnMyWay'),
    email_notify_review_request: isFeatureEnabled(plan, 'emailReviewRequest'),
  };

  const { error } = await admin.from('tenant_operational_settings').upsert(patch, {
    onConflict: 'tenant_id',
  });

  if (error) return { error: error.message };

  revalidatePath('/tenant/settings/operations', 'page');
  revalidatePath('/tenant/getting-started', 'page');
  return { success: true };
}
