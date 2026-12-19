import { MARKETING_PLAN_ORDER } from '@/lib/billing/marketingPlanCatalog';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { TEXT_PACK_PLAN_MESSAGE } from '@/lib/billing/textPacks';
import type { MarketingFaqItem } from '@/lib/marketing/homepageContent';

function planPriceSentence(): string {
  const plans = MARKETING_PLAN_ORDER.map((tier) => {
    const plan = PLATFORM_TIER_ENTITLEMENTS[tier];
    return `${plan.displayName} is $${plan.monthlyPriceUsd} per month, or $${plan.annualEffectiveMonthlyUsd} per month when billed annually`;
  }).join('; ');

  return `${plans}. Every plan includes a 7-day free trial with no credit card required. There is no add-on catalog. Text packs are the only prepaid extra. ${TEXT_PACK_PLAN_MESSAGE}`;
}

/**
 * Owner questions grounded in docs/agents/marketing-owner-pains.md and plan entitlements.
 * Answers name Clean Scheduler behavior only.
 */
export const OWNER_FAQ: MarketingFaqItem[] = [
  {
    question: 'Will a repeating schedule create two visits for the same time?',
    answer:
      'Before you save a new series or change one, Clean Scheduler lists the visits for the next 60 days, with the date, time, and cleaner. Saving is blocked when that client already has another active series in the same time slot. The message names the series that conflicts. Back-to-back visits are allowed.',
  },
  {
    question: 'Who hears about a cancellation?',
    answer:
      'Cancellation mail and in-app notices go to the cleaner, the office, and the customer. There is no customer-portal cancel button.',
  },
  {
    question: 'What happens if a card hold fails?',
    answer:
      'A failed card hold leaves the visit scheduled and marks it at risk. The office can retry the payment, contact the client, or cancel. A failed hold does not remove the job.',
  },
  {
    question: 'Can I see quality next to revenue?',
    answer:
      'Quality and profit is for owners and admins only. Pick a date range to see revenue, quote close rate, complaints, re-cleans, and refunds by client and by cleaner. Quote close rate is quotes accepted divided by non-draft quotes. Log a complaint or a re-clean from the visit. It also shows on the customer and the service location. Cleaning staff can read the complaints for the visits they work.',
  },
  {
    question: 'Are features sold as add-ons?',
    answer:
      'No. Starter, Business, and Pro each include the features for that plan. There is no add-on catalog to stack. Text packs are the only prepaid extra, for SMS segments beyond what the plan includes.',
  },
  {
    question: 'How do I schedule cleaning crews?',
    answer:
      'Assign cleaning staff to recurring routes, track visit completion in the field, and export payroll from completed work on Business and Pro. Recurring visit rules can set default assignees. Day, week, and month views filter by employee. Field employees check in and complete visits from mobile-friendly views. Payroll export is not a full HR timeclock.',
  },
  {
    question: 'What can customers do in the portal?',
    answer:
      'On Business and Pro, clients can view upcoming and past cleanings, pay invoices online when Stripe Connect is connected, and request a reschedule. Office staff approve or deny reschedule requests. There is no customer-portal button that cancels a visit. Starter does not include the customer portal.',
  },
  {
    question: 'How much does Clean Scheduler cost?',
    answer: planPriceSentence(),
  },
];
