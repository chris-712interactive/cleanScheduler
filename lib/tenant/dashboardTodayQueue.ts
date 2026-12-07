import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { getTenantOutstandingInvoicesSummary } from '@/lib/billing/outstandingInvoices';
import { countPendingRescheduleRequests } from '@/lib/tenant/pendingRescheduleRequestCount';
import { countPendingTimeOffRequests } from '@/lib/tenant/pendingTimeOffCount';
import { countPendingHoursChanges } from '@/lib/tenant/employeeHoursPolicy';
import { countScheduleRenewalReminders } from '@/lib/tenant/scheduleRenewalQueue';
import {
  countCustomersNeedingConsultationAction,
  CUSTOMERS_NEEDING_CONSULTATION_HREF,
} from '@/lib/tenant/customerConsultation';
import { countPropertiesNeedingConsultation } from '@/lib/tenant/propertyConsultationRequest';
import { countScheduleIssues, SCHEDULE_ISSUES_TAB_HREF } from '@/lib/tenant/scheduleIssuesQueue';
import { countUnscheduledPaidCleans } from '@/lib/billing/applySubscriptionCoverage';
import { getTenantTodaysJobsSummary } from '@/lib/tenant/todaysJobs';
import { countPaymentFailedVisits } from '@/lib/schedule/visitAlerts';

export interface DashboardTodayQueueItem {
  id: string;
  label: string;
  detail: string;
  href: string;
  tone: 'brand' | 'warn' | 'muted';
}

/**
 * Today is a list of work still waiting. A day whose jobs are all finished
 * stays off this list; the jobs chart already shows them as completed.
 */
export function todayJobsQueueItem(todaysJobs: {
  count: number;
  scheduledCount: number;
  todayKey: string;
}): DashboardTodayQueueItem | null {
  if (todaysJobs.scheduledCount <= 0) return null;

  return {
    id: 'schedule',
    label: `${todaysJobs.count} job${todaysJobs.count === 1 ? '' : 's'} today`,
    detail: `${todaysJobs.scheduledCount} still scheduled`,
    href: `/schedule?date=${todaysJobs.todayKey}&view=day`,
    tone: 'brand',
  };
}

export interface DashboardTodayQueue {
  pendingReschedules: number;
  todaysJobCount: number;
  outstandingCount: number;
  pastDueCount: number;
  awaitingReceiptCount: number;
  awaitingDepositCount: number;
  matchSuggestionCount: number;
  scheduleRenewalCount: number;
  pendingTimeOffCount: number;
  pendingHoursChangeCount: number;
  scheduleIssueCount: number;
  consultationActionCount: number;
  items: DashboardTodayQueueItem[];
}

export async function getDashboardTodayQueue(
  db: SupabaseClient<Database>,
  tenantId: string,
): Promise<DashboardTodayQueue> {
  const [
    pendingReschedules,
    todaysJobs,
    outstanding,
    awaitingReceiptRes,
    awaitingDepositRes,
    matchSuggestionRes,
    scheduleRenewalCount,
    pendingTimeOffCount,
    pendingHoursChangeCount,
    scheduleIssueCount,
    unscheduledPaidCount,
    consultationActionCount,
    propertyRequestCount,
    paymentFailedCount,
  ] = await Promise.all([
    countPendingRescheduleRequests(db, tenantId),
    getTenantTodaysJobsSummary(db, tenantId),
    getTenantOutstandingInvoicesSummary(db, tenantId),
    db
      .from('tenant_invoice_payments')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('recorded_via', 'manual')
      .is('received_at', null),
    db
      .from('tenant_invoice_payments')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('recorded_via', 'manual')
      .not('received_at', 'is', null)
      .is('deposited_at', null),
    db
      .from('payment_match_suggestions')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('status', 'suggested'),
    countScheduleRenewalReminders(db, tenantId),
    countPendingTimeOffRequests(db, tenantId),
    countPendingHoursChanges(db, tenantId),
    countScheduleIssues(db, tenantId),
    countUnscheduledPaidCleans(db, tenantId),
    countCustomersNeedingConsultationAction(db, tenantId),
    countPropertiesNeedingConsultation(db, tenantId),
    countPaymentFailedVisits(db, tenantId),
  ]);

  const awaitingReceiptCount = awaitingReceiptRes.count ?? 0;
  const awaitingDepositCount = awaitingDepositRes.count ?? 0;
  const matchSuggestionCount = matchSuggestionRes.count ?? 0;

  const items: DashboardTodayQueueItem[] = [];

  if (pendingReschedules > 0) {
    items.push({
      id: 'reschedule',
      label: `${pendingReschedules} reschedule request${pendingReschedules === 1 ? '' : 's'}`,
      detail: 'Customers waiting on a new time',
      href: '/schedule/reschedule-requests',
      tone: 'warn',
    });
  }

  if (pendingTimeOffCount > 0) {
    items.push({
      id: 'time-off',
      label: `${pendingTimeOffCount} time off request${pendingTimeOffCount === 1 ? '' : 's'}`,
      detail: 'Team members waiting on approval',
      href: '/schedule/time-off-requests',
      tone: 'warn',
    });
  }

  if (pendingHoursChangeCount > 0) {
    items.push({
      id: 'hours-changes',
      label: `${pendingHoursChangeCount} hour change${pendingHoursChangeCount === 1 ? '' : 's'}`,
      detail: 'Weekly hours waiting on approval',
      href: '/schedule/hours-requests',
      tone: 'warn',
    });
  }

  if (consultationActionCount > 0) {
    items.push({
      id: 'consultations',
      label: `${consultationActionCount} customer${consultationActionCount === 1 ? '' : 's'} need consultation scheduled`,
      detail: 'Schedule a consultation before sending quotes',
      href: CUSTOMERS_NEEDING_CONSULTATION_HREF,
      tone: 'warn',
    });
  }

  if (propertyRequestCount > 0) {
    items.push({
      id: 'property-requests',
      label: `${propertyRequestCount} new location${propertyRequestCount === 1 ? '' : 's'} need a consultation`,
      detail: 'Customers asked to add a property',
      href: CUSTOMERS_NEEDING_CONSULTATION_HREF,
      tone: 'warn',
    });
  }

  if (unscheduledPaidCount > 0) {
    items.push({
      id: 'paid-unscheduled',
      label: `${unscheduledPaidCount} paid period${unscheduledPaidCount === 1 ? '' : 's'} with nothing scheduled`,
      detail: 'A subscription was paid and no upcoming clean is on the calendar',
      href: '/billing/service-plans',
      tone: 'warn',
    });
  }

  if (paymentFailedCount > 0) {
    items.push({
      id: 'payment-risk',
      label: `${paymentFailedCount} at-risk visit${paymentFailedCount === 1 ? '' : 's'}`,
      detail: 'Payment failed. The visit is still on the schedule.',
      href: '/schedule',
      tone: 'warn',
    });
  }

  if (scheduleIssueCount > 0) {
    items.push({
      id: 'schedule-issues',
      label: `${scheduleIssueCount} appointment${scheduleIssueCount === 1 ? '' : 's'} need attention`,
      detail: 'Missing crew, pricing, conflicts, time off overlaps, or open reschedule requests',
      href: SCHEDULE_ISSUES_TAB_HREF,
      tone: 'warn',
    });
  }

  const scheduleItem = todayJobsQueueItem(todaysJobs);
  if (scheduleItem) items.push(scheduleItem);

  if (outstanding.pastDueCount > 0) {
    items.push({
      id: 'overdue',
      label: `${outstanding.pastDueCount} overdue invoice${outstanding.pastDueCount === 1 ? '' : 's'}`,
      detail: `${outstanding.invoiceCount} open with balance due`,
      href: '/billing/invoices',
      tone: 'warn',
    });
  } else if (outstanding.invoiceCount > 0) {
    items.push({
      id: 'outstanding',
      label: `${outstanding.invoiceCount} open invoice${outstanding.invoiceCount === 1 ? '' : 's'}`,
      detail: 'Follow up on collections',
      href: '/billing/invoices',
      tone: 'brand',
    });
  }

  if (awaitingReceiptCount > 0) {
    items.push({
      id: 'audit-receipt',
      label: `${awaitingReceiptCount} payment${awaitingReceiptCount === 1 ? '' : 's'} awaiting receipt`,
      detail: 'Checks and cash not yet marked received',
      href: '/billing/payment-audits?filter=awaiting_receipt',
      tone: 'warn',
    });
  }

  if (awaitingDepositCount > 0) {
    items.push({
      id: 'audit-deposit',
      label: `${awaitingDepositCount} payment${awaitingDepositCount === 1 ? '' : 's'} awaiting deposit`,
      detail: 'Mark when deposited to the bank',
      href: '/billing/payment-audits?filter=awaiting_deposit',
      tone: 'brand',
    });
  }

  if (matchSuggestionCount > 0) {
    items.push({
      id: 'bank-match',
      label: `${matchSuggestionCount} bank deposit match${matchSuggestionCount === 1 ? '' : 'es'}`,
      detail: 'Review suggested invoice matches',
      href: '/billing/bank-connection',
      tone: 'brand',
    });
  }

  if (scheduleRenewalCount > 0) {
    items.push({
      id: 'schedule-renewal',
      label: `${scheduleRenewalCount} customer${scheduleRenewalCount === 1 ? '' : 's'} need more visits`,
      detail: 'Recurring service with no upcoming appointments',
      href: '/schedule',
      tone: 'warn',
    });
  }

  return {
    pendingReschedules,
    todaysJobCount: todaysJobs.count,
    outstandingCount: outstanding.invoiceCount,
    pastDueCount: outstanding.pastDueCount,
    awaitingReceiptCount,
    awaitingDepositCount,
    matchSuggestionCount,
    scheduleRenewalCount,
    pendingTimeOffCount,
    pendingHoursChangeCount,
    scheduleIssueCount,
    consultationActionCount,
    items,
  };
}
