import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { FeatureUpgradePanel } from '@/components/billing/FeatureUpgradePanel';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { normalizePaymentMethodsFromDb } from '@/lib/tenant/operationalSettings';
import {
  getEntitlementsForPlan,
  isFeatureEnabled,
  resolveTenantEntitlementPlan,
  resolveTenantSubscriptionTier,
} from '@/lib/billing/entitlements';
import {
  countApplicantSmsSegmentsUsedThisMonth,
  countSmsSegmentsUsedThisMonth,
  formatApplicantSmsUsageSummary,
  formatSmsUsageSummary,
  resolveTenantSmsCommunicationAllowed,
} from '@/lib/billing/smsCredits';
import { allowanceWarning, applicantUsesSeparateCap } from '@/lib/billing/textPacks';
import { loadTextingBilling } from '@/lib/billing/loadTextingBilling';
import { canUseTexting } from '@/lib/billing/tenantSubscriptionAccess';
import Link from 'next/link';
import { isSentDmConfigured } from '@/lib/sms/sentDmServer';
import { normalizeMessagingChannelsFromDb } from '@/lib/sms/sentMessagingChannels';
import { DEFAULT_CONSULTATION_DURATION_MINUTES } from '@/lib/tenant/consultationDuration';
import { OperationalSettingsForm } from '../OperationalSettingsForm';
import { capabilitiesForSegment } from '@/lib/tenant/serviceSegment';
import { EmployeeHoursPolicyForm } from './EmployeeHoursPolicyForm';
import { MileageSettingsForm } from './MileageSettingsForm';
import styles from './operations-settings.module.scss';

export const dynamic = 'force-dynamic';

export default async function TenantOperationsSettingsPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/operations');
  const canEdit = canManageTeamInvitesAndRoles(membership.role);
  const admin = createAdminClient();
  const [billing, plan, subscriptionTier, smsAllowed] = await Promise.all([
    loadTextingBilling(admin, membership.tenantId),
    resolveTenantEntitlementPlan(admin, membership.tenantId),
    resolveTenantSubscriptionTier(admin, membership.tenantId),
    resolveTenantSmsCommunicationAllowed(admin, membership.tenantId),
  ]);
  const textingPaid = canUseTexting(billing.status, billing.rawStripeStatus);
  const smsTierEnabled = textingPaid && isFeatureEnabled(plan, 'smsCommunication');
  const applicantSmsEnabled = textingPaid && isFeatureEnabled(plan, 'applicantSms');
  const smsTrialLocked = !textingPaid;
  const sentDmConfigured = isSentDmConfigured();
  const smsUsed =
    smsAllowed || applicantSmsEnabled
      ? await countSmsSegmentsUsedThisMonth(admin, membership.tenantId)
      : 0;
  const applicantSmsUsed = applicantSmsEnabled
    ? await countApplicantSmsSegmentsUsedThisMonth(admin, membership.tenantId)
    : 0;
  const smsUsageSummary = smsAllowed
    ? formatSmsUsageSummary(smsUsed, subscriptionTier ?? 'pro')
    : null;
  const applicantUsageSummary = applicantSmsEnabled
    ? formatApplicantSmsUsageSummary(applicantSmsUsed, plan)
    : null;
  const applicantSeparateCap = applicantSmsEnabled && applicantUsesSeparateCap(plan);
  const applicantWarning = applicantSeparateCap
    ? allowanceWarning(
        applicantSmsUsed,
        getEntitlementsForPlan(plan).limits.includedApplicantSmsCreditsMonthly,
        'Applicant texts',
      )
    : null;
  const invoiceReminderEmailEditable = isFeatureEnabled(plan, 'invoiceReminderEmail');
  const visitReminderEmailEditable = isFeatureEnabled(plan, 'emailVisitReminders');
  const onMyWayEmailEditable = isFeatureEnabled(plan, 'emailOnMyWay');
  const reviewRequestEmailEditable = isFeatureEnabled(plan, 'emailReviewRequest');
  const invoiceReminderSmsEditable = smsAllowed;
  const { data: hoursPolicyRow } = await admin
    .from('tenant_operational_settings')
    .select(
      'employees_can_edit_own_hours, employee_hours_require_approval, mileage_reimbursement_enabled, mileage_rate_cents_per_mile, mileage_ask_odometer, mileage_count_commute_to_first, mileage_count_return_home, mileage_count_between_stops, mileage_count_office_legs',
    )
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  const supabase = createTenantPortalDbClient();
  const opsSelect =
    'accepted_quote_schedule_mode, invoice_expectation, allowed_customer_payment_methods, email_notify_quote_sent, email_notify_quote_accepted, email_notify_quote_declined, sms_notify_quote_sent, sms_notify_quote_accepted, sms_notify_quote_declined, sms_notify_visit_reminder, email_notify_visit_reminder, email_notify_on_my_way, email_notify_review_request, email_notify_visit_summary, review_request_delay_hours, review_request_min_days_between, client_ratings_enabled, client_rating_low_score_threshold, email_notify_invoice_overdue, sms_notify_invoice_overdue, email_notify_customer_message, email_notify_staff_reply, check_reminder_hold_days, check_hold_through_deposit, require_consultation_before_quote, consultation_duration_minutes, consultation_required_fields, recurring_starts_after_initial, allow_same_day_initial_recurring, messaging_channels, public_booking_request_enabled, service_segment';
  const opsLegacySelect = opsSelect
    .replace(', email_notify_visit_summary', '')
    .replace(', review_request_delay_hours', '')
    .replace(', review_request_min_days_between', '')
    .replace(', client_ratings_enabled', '')
    .replace(', client_rating_low_score_threshold', '');
  const opsResult = await supabase
    .from('tenant_operational_settings')
    .select(opsSelect)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  let opsRow = opsResult.data;
  if (
    opsResult.error &&
    (isMissingColumnError(opsResult.error, 'email_notify_visit_summary') ||
      isMissingColumnError(opsResult.error, 'review_request_delay_hours') ||
      isMissingColumnError(opsResult.error, 'review_request_min_days_between') ||
      isMissingColumnError(opsResult.error, 'client_ratings_enabled') ||
      isMissingColumnError(opsResult.error, 'client_rating_low_score_threshold'))
  ) {
    const legacy = await supabase
      .from('tenant_operational_settings')
      .select(opsLegacySelect)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();
    const legacyRow = legacy.data as typeof opsRow;
    opsRow = legacyRow
      ? {
          ...legacyRow,
          email_notify_visit_summary: false,
          review_request_delay_hours: 0,
          review_request_min_days_between: 30,
          client_ratings_enabled: true,
          client_rating_low_score_threshold: 3,
        }
      : null;
  }

  const opsSnapshot = opsRow
    ? {
        accepted_quote_schedule_mode: opsRow.accepted_quote_schedule_mode,
        invoice_expectation: opsRow.invoice_expectation,
        allowed_customer_payment_methods: normalizePaymentMethodsFromDb(
          opsRow.allowed_customer_payment_methods,
        ),
        email_notify_quote_sent: opsRow.email_notify_quote_sent,
        email_notify_quote_accepted: opsRow.email_notify_quote_accepted,
        email_notify_quote_declined: opsRow.email_notify_quote_declined,
        sms_notify_quote_sent: opsRow.sms_notify_quote_sent,
        sms_notify_quote_accepted: opsRow.sms_notify_quote_accepted,
        sms_notify_quote_declined: opsRow.sms_notify_quote_declined,
        sms_notify_visit_reminder: opsRow.sms_notify_visit_reminder,
        email_notify_visit_reminder: opsRow.email_notify_visit_reminder,
        email_notify_on_my_way: opsRow.email_notify_on_my_way,
        email_notify_review_request: opsRow.email_notify_review_request,
        email_notify_visit_summary: opsRow.email_notify_visit_summary ?? false,
        review_request_delay_hours: opsRow.review_request_delay_hours ?? 0,
        review_request_min_days_between: opsRow.review_request_min_days_between ?? 30,
        client_ratings_enabled: opsRow.client_ratings_enabled ?? true,
        client_rating_low_score_threshold: opsRow.client_rating_low_score_threshold ?? 3,
        email_notify_invoice_overdue: opsRow.email_notify_invoice_overdue,
        sms_notify_invoice_overdue: opsRow.sms_notify_invoice_overdue,
        email_notify_customer_message: opsRow.email_notify_customer_message,
        email_notify_staff_reply: opsRow.email_notify_staff_reply,
        check_reminder_hold_days: opsRow.check_reminder_hold_days,
        check_hold_through_deposit: opsRow.check_hold_through_deposit,
        require_consultation_before_quote: opsRow.require_consultation_before_quote,
        consultation_duration_minutes:
          opsRow.consultation_duration_minutes ?? DEFAULT_CONSULTATION_DURATION_MINUTES,
        consultation_required_fields: opsRow.consultation_required_fields ?? [],
        recurring_starts_after_initial: opsRow.recurring_starts_after_initial ?? true,
        allow_same_day_initial_recurring: opsRow.allow_same_day_initial_recurring ?? false,
        messaging_channels: normalizeMessagingChannelsFromDb(opsRow.messaging_channels),
      }
    : {
        accepted_quote_schedule_mode: 'prompt_staff' as const,
        invoice_expectation: 'pay_after_service' as const,
        allowed_customer_payment_methods: normalizePaymentMethodsFromDb(undefined),
        email_notify_quote_sent: true,
        email_notify_quote_accepted: true,
        email_notify_quote_declined: true,
        sms_notify_quote_sent: false,
        sms_notify_quote_accepted: false,
        sms_notify_quote_declined: false,
        sms_notify_visit_reminder: false,
        email_notify_visit_reminder: false,
        email_notify_on_my_way: false,
        email_notify_review_request: false,
        email_notify_visit_summary: false,
        review_request_delay_hours: 0,
        review_request_min_days_between: 30,
        client_ratings_enabled: true,
        client_rating_low_score_threshold: 3,
        email_notify_invoice_overdue: true,
        sms_notify_invoice_overdue: false,
        email_notify_customer_message: true,
        email_notify_staff_reply: true,
        check_reminder_hold_days: 7,
        check_hold_through_deposit: false,
        require_consultation_before_quote: true,
        consultation_duration_minutes: DEFAULT_CONSULTATION_DURATION_MINUTES,
        consultation_required_fields: [],
        recurring_starts_after_initial: true,
        allow_same_day_initial_recurring: false,
        messaging_channels: normalizeMessagingChannelsFromDb(undefined),
      };

  return (
    <>
      <PageHeader
        title="Operations"
        titleHint="Defaults for quotes, scheduling, customer payments, and notifications."
        backHref="/settings"
        backLabel="Settings"
      />

      <Stack gap={6}>
        {!canEdit ? (
          <p className={styles.readOnlyNotice} role="status">
            You can view operational settings here. Only owners and admins can make changes.
          </p>
        ) : null}

        {!textingPaid ? (
          <FeatureUpgradePanel
            title="Texting unlocks once your subscription starts"
            description="Applicant texts and customer texts stay off until this workspace has an active paid subscription."
          />
        ) : !smsTierEnabled ? (
          <FeatureUpgradePanel
            title="Upgrade to unlock text notifications"
            description="Pro includes customer text alerts for quotes, visit reminders, and overdue invoices — 25,000 segments per month."
          />
        ) : null}

        {applicantUsageSummary ? (
          <div className={styles.planNotice} id="applicant-texting">
            <p className={styles.planNoticeTitle}>Text job applicants</p>
            <p className={styles.planNoticeBody}>
              {applicantUsageSummary}. General customer texting stays on Pro.
              {applicantWarning ? ` ${applicantWarning.message}` : ''}{' '}
              <Link href="/billing#text-packs" className={styles.planNoticeLink}>
                Buy a text pack
              </Link>
            </p>
          </div>
        ) : null}

        <EmployeeHoursPolicyForm
          tenantSlug={membership.tenantSlug}
          employeesCanEditOwnHours={hoursPolicyRow?.employees_can_edit_own_hours ?? true}
          employeeHoursRequireApproval={hoursPolicyRow?.employee_hours_require_approval ?? false}
          readOnly={!canEdit}
        />

        <MileageSettingsForm
          tenantSlug={membership.tenantSlug}
          reimbursementEnabled={hoursPolicyRow?.mileage_reimbursement_enabled ?? false}
          rateCentsPerMile={hoursPolicyRow?.mileage_rate_cents_per_mile ?? null}
          askOdometer={hoursPolicyRow?.mileage_ask_odometer ?? false}
          countCommuteToFirst={hoursPolicyRow?.mileage_count_commute_to_first ?? false}
          countReturnHome={hoursPolicyRow?.mileage_count_return_home ?? false}
          countBetweenStops={hoursPolicyRow?.mileage_count_between_stops ?? true}
          countOfficeLegs={hoursPolicyRow?.mileage_count_office_legs ?? true}
          readOnly={!canEdit}
        />

        <OperationalSettingsForm
          tenantSlug={membership.tenantSlug}
          snapshot={opsSnapshot}
          consultationGroups={capabilitiesForSegment(opsRow?.service_segment).consultationGroups}
          readOnly={!canEdit}
          smsEditable={smsAllowed}
          smsTrialLocked={smsTrialLocked}
          sentDmConfigured={sentDmConfigured}
          invoiceReminderEmailEditable={invoiceReminderEmailEditable}
          visitReminderEmailEditable={visitReminderEmailEditable}
          onMyWayEmailEditable={onMyWayEmailEditable}
          reviewRequestEmailEditable={reviewRequestEmailEditable}
          invoiceReminderSmsEditable={invoiceReminderSmsEditable}
          smsUsageSummary={smsUsageSummary}
        />
      </Stack>
    </>
  );
}
