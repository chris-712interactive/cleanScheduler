import type { SupabaseClient } from '@supabase/supabase-js';
import { isFeatureEnabled, type EntitlementPlanKey } from '@/lib/billing/entitlements';
import type { Database } from '@/lib/supabase/database.types';
import {
  loadOwnerOnboardingProfileState,
  markChecklistCompleted,
  resolveChecklistUiState,
  type ChecklistUiState,
  type OwnerOnboardingProfileChecklistState,
} from '@/lib/tenant/ownerOnboardingState';

export interface OwnerOnboardingStep {
  id: string;
  title: string;
  detail: string;
  href: string;
  complete: boolean;
  optional?: boolean;
  locked?: boolean;
  lockedReason?: string;
  skipped?: boolean;
}

export interface OwnerOnboardingChecklist {
  steps: OwnerOnboardingStep[];
  completedCount: number;
  totalRequired: number;
  incompleteRequiredCount: number;
  allRequiredComplete: boolean;
  uiState: ChecklistUiState;
  snoozedUntil: string | null;
  profileState: OwnerOnboardingProfileChecklistState;
}

const CORE_ONBOARDING_STEP_IDS = ['business', 'customer', 'quote', 'visit'] as const;

export function getNextIncompleteRequiredSteps(
  checklist: OwnerOnboardingChecklist,
  limit = 2,
): OwnerOnboardingStep[] {
  return checklist.steps.filter((step) => !step.optional && !step.complete).slice(0, limit);
}

export function hasCompletedCoreOnboardingSteps(checklist: OwnerOnboardingChecklist): boolean {
  const ids = checklist.steps.some((step) => step.id === 'consultation')
    ? (['business', 'customer', 'consultation', 'quote', 'visit'] as const)
    : CORE_ONBOARDING_STEP_IDS;
  return ids.every((id) => checklist.steps.find((step) => step.id === id)?.complete ?? false);
}

export interface OwnerOnboardingChecklistInput {
  tenantId: string;
  connectStatus: string | null | undefined;
  entitlementPlan: EntitlementPlanKey;
  profileState: OwnerOnboardingProfileChecklistState;
  now?: Date;
}

function isBusinessProfileComplete(tenant: {
  name: string | null;
  timezone: string | null;
  business_email: string | null;
  business_phone: string | null;
  address_line1: string | null;
  city: string | null;
}): boolean {
  const hasName = Boolean(tenant.name?.trim());
  const hasTimezone = Boolean(tenant.timezone?.trim());
  const hasContact = Boolean(tenant.business_email?.trim() || tenant.business_phone?.trim());
  const hasLocation = Boolean(tenant.address_line1?.trim() || tenant.city?.trim());
  return hasName && hasTimezone && hasContact && hasLocation;
}

export function buildOwnerOnboardingChecklist(
  input: OwnerOnboardingChecklistInput,
  counts: {
    hasQuotes: boolean;
    hasCustomers: boolean;
    hasVisits: boolean;
    requireConsultationBeforeQuote: boolean;
    hasConsultations: boolean;
    hasInvoices: boolean;
    hasTeam: boolean;
    hasCompensation: boolean;
    hasBank: boolean;
    businessComplete: boolean;
    connectComplete: boolean;
    customerUpdatesComplete: boolean;
    reviewLinkComplete: boolean;
  },
): OwnerOnboardingChecklist {
  const skips = new Set(input.profileState.checklist_optional_skips);
  const skippedOrComplete = (id: string, complete: boolean) => complete || skips.has(id);
  const skippedFlag = (id: string, complete: boolean) => skips.has(id) && !complete;
  const plaidAllowed = isFeatureEnabled(input.entitlementPlan, 'plaidReconciliation');
  /** Stripe Connect is locked on free trial (fraud control) — same paid gate as SMS/API. */
  const connectAllowed = input.entitlementPlan !== 'trial';

  const steps: OwnerOnboardingStep[] = [
    {
      id: 'business',
      title: 'Complete business profile',
      detail: 'Company name, timezone, contact info, and address',
      href: '/settings/business',
      complete: skippedOrComplete('business', counts.businessComplete),
      skipped: skippedFlag('business', counts.businessComplete),
    },
    {
      id: 'customer',
      title: 'Add a customer',
      detail: 'Add someone you can quote and schedule for, or import a Jobber client list',
      href: '/customers/new',
      complete: skippedOrComplete('customer', counts.hasCustomers),
      skipped: skippedFlag('customer', counts.hasCustomers),
    },
    ...(counts.requireConsultationBeforeQuote
      ? [
          {
            id: 'consultation',
            title: 'Schedule your first consultation',
            detail: 'Book a consultation before you create a quote',
            href: '/schedule/new?purpose=consultation',
            complete: skippedOrComplete('consultation', counts.hasConsultations),
            skipped: skippedFlag('consultation', counts.hasConsultations),
          },
        ]
      : []),
    {
      id: 'quote',
      title: 'Create your first quote',
      detail: counts.requireConsultationBeforeQuote
        ? 'Price the job after the consultation'
        : 'Price a job for a customer before scheduling or invoicing',
      href: '/quotes/new',
      complete: skippedOrComplete('quote', counts.hasQuotes),
      skipped: skippedFlag('quote', counts.hasQuotes),
    },
    {
      id: 'visit',
      title: 'Schedule a visit',
      detail: 'Put accepted work on the calendar',
      href: '/schedule/new',
      complete: skippedOrComplete('visit', counts.hasVisits),
      skipped: skippedFlag('visit', counts.hasVisits),
    },
    {
      id: 'connect',
      title: 'Set up online payments',
      detail: connectAllowed
        ? 'Connect Stripe to accept cards and subscriptions'
        : 'Available after you subscribe — card payments are locked during the free trial',
      href: connectAllowed ? '/billing/payment-setup' : '/billing',
      complete: skippedOrComplete('connect', counts.connectComplete),
      optional: !connectAllowed,
      locked: !connectAllowed,
      lockedReason: connectAllowed ? undefined : 'Subscribe to unlock card payments',
      skipped: skippedFlag('connect', counts.connectComplete),
    },
    {
      id: 'invoice',
      title: 'Send a customer invoice',
      detail: 'Bill for completed work',
      href: '/billing/invoices/new',
      complete: skippedOrComplete('invoice', counts.hasInvoices),
      skipped: skippedFlag('invoice', counts.hasInvoices),
    },
    {
      id: 'team',
      title: 'Invite a teammate',
      detail: 'Give office staff or crew access to this workspace',
      href: '/employees/new',
      complete: skippedOrComplete('team', counts.hasTeam),
      skipped: skippedFlag('team', counts.hasTeam),
    },
    {
      id: 'customer_updates',
      title: 'Turn on customer update emails',
      detail: 'Optional — visit reminders, on-my-way, and review requests',
      href: '/settings/operations',
      complete: skippedOrComplete('customer_updates', counts.customerUpdatesComplete),
      optional: true,
      skipped: skippedFlag('customer_updates', counts.customerUpdatesComplete),
    },
    {
      id: 'review_link',
      title: 'Add your Google review link',
      detail: 'Optional — used when asking happy customers for reviews',
      href: '/settings/business',
      complete: skippedOrComplete('review_link', counts.reviewLinkComplete),
      optional: true,
      skipped: skippedFlag('review_link', counts.reviewLinkComplete),
    },
    {
      id: 'compensation',
      title: 'Set compensation rules',
      detail: 'Optional — feeds payroll and tips reports',
      href: '/settings/compensation',
      complete: skippedOrComplete('compensation', counts.hasCompensation),
      optional: true,
      skipped: skippedFlag('compensation', counts.hasCompensation),
    },
    {
      id: 'bank',
      title: 'Connect your bank',
      detail: plaidAllowed
        ? 'Optional — match Zelle and ACH deposits to invoices'
        : 'Available on Business after you subscribe',
      href: plaidAllowed ? '/billing/bank-connection' : '/billing',
      complete: skippedOrComplete('bank', counts.hasBank),
      optional: true,
      locked: !plaidAllowed,
      lockedReason: plaidAllowed ? undefined : 'Subscribe to unlock bank reconciliation',
      skipped: skippedFlag('bank', counts.hasBank),
    },
  ];

  const required = steps.filter((step) => !step.optional);
  const completedCount = required.filter((step) => step.complete).length;
  const incompleteRequiredCount = required.filter((step) => !step.complete).length;
  const allRequiredComplete = incompleteRequiredCount === 0;
  const uiState = allRequiredComplete
    ? 'complete'
    : resolveChecklistUiState(input.profileState, input.now);

  return {
    steps,
    completedCount,
    totalRequired: required.length,
    incompleteRequiredCount,
    allRequiredComplete,
    uiState,
    snoozedUntil: input.profileState.checklist_snoozed_until,
    profileState: input.profileState,
  };
}

export async function getOwnerOnboardingChecklist(
  db: SupabaseClient<Database>,
  admin: SupabaseClient<Database>,
  input: Omit<OwnerOnboardingChecklistInput, 'profileState'> & {
    profileState?: OwnerOnboardingProfileChecklistState;
  },
): Promise<OwnerOnboardingChecklist> {
  const profileState =
    input.profileState ?? (await loadOwnerOnboardingProfileState(admin, input.tenantId));

  const [
    quotesRes,
    customersRes,
    visitsRes,
    consultationsRes,
    invoicesRes,
    membersRes,
    invitesRes,
    compensationRes,
    bankRes,
    tenantRes,
    opsRes,
  ] = await Promise.all([
    db
      .from('tenant_quotes')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .is('superseded_by_quote_id', null),
    db
      .from('customers')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .eq('status', 'active'),
    db
      .from('tenant_scheduled_visits')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .eq('visit_purpose', 'service'),
    db
      .from('tenant_scheduled_visits')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .eq('visit_purpose', 'consultation')
      .neq('status', 'cancelled'),
    db
      .from('tenant_invoices')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .neq('status', 'void'),
    db
      .from('tenant_memberships')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .eq('is_active', true),
    db
      .from('employee_invites')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .is('used_at', null)
      .gt('expires_at', new Date().toISOString()),
    db
      .from('compensation_rules')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .eq('is_active', true),
    db
      .from('bank_links')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', input.tenantId)
      .neq('status', 'disconnected'),
    db
      .from('tenants')
      .select(
        'name, timezone, business_email, business_phone, address_line1, city, customer_review_url',
      )
      .eq('id', input.tenantId)
      .maybeSingle(),
    db
      .from('tenant_operational_settings')
      .select(
        'email_notify_visit_reminder, email_notify_on_my_way, email_notify_review_request, require_consultation_before_quote',
      )
      .eq('tenant_id', input.tenantId)
      .maybeSingle(),
  ]);

  const tenant = tenantRes.data;
  const connectComplete = input.connectStatus === 'complete';
  const ops = opsRes.data;
  const customerUpdatesComplete = Boolean(
    ops?.email_notify_visit_reminder &&
    ops?.email_notify_on_my_way &&
    ops?.email_notify_review_request,
  );
  const reviewLinkComplete = Boolean(tenant?.customer_review_url?.trim());

  const countArgs = {
    hasQuotes: (quotesRes.count ?? 0) > 0,
    hasCustomers: (customersRes.count ?? 0) > 0,
    hasVisits: (visitsRes.count ?? 0) > 0,
    requireConsultationBeforeQuote: ops?.require_consultation_before_quote ?? true,
    hasConsultations: (consultationsRes.count ?? 0) > 0,
    hasInvoices: (invoicesRes.count ?? 0) > 0,
    hasTeam: (membersRes.count ?? 0) > 1 || (invitesRes.count ?? 0) > 0,
    hasCompensation: (compensationRes.count ?? 0) > 0,
    hasBank: (bankRes.count ?? 0) > 0,
    businessComplete: tenant ? isBusinessProfileComplete(tenant) : false,
    connectComplete,
    customerUpdatesComplete,
    reviewLinkComplete,
  };

  let checklist = buildOwnerOnboardingChecklist(
    {
      ...input,
      profileState,
    },
    countArgs,
  );

  if (checklist.allRequiredComplete && !profileState.checklist_completed_at) {
    await markChecklistCompleted(admin, input.tenantId);
    const refreshed = await loadOwnerOnboardingProfileState(admin, input.tenantId);
    checklist = buildOwnerOnboardingChecklist({ ...input, profileState: refreshed }, countArgs);
  }

  return checklist;
}
