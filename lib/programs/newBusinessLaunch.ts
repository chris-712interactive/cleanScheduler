import { LEGAL_OPERATOR_NAME } from '@/lib/legal/site';

/**
 * New Business Launch Program.
 * Rename the program in NEW_BUSINESS_LAUNCH_PROGRAM_NAME only.
 * Public copy, admin labels, email, and the Stripe coupon name read it from here.
 */

export const NEW_BUSINESS_LAUNCH_PROGRAM_NAME = 'New Business Launch Program';

/** Official Rules date. This is copy, not a billing or selection rule. */
export const NEW_BUSINESS_LAUNCH_TERMS_UPDATED = 'December 8, 2026';

export const NEW_BUSINESS_LAUNCH_SPONSOR_NAME = LEGAL_OPERATOR_NAME;

export const NEW_BUSINESS_LAUNCH_SPONSOR_PLACE = 'Fort Myers, Florida';

export const NEW_BUSINESS_LAUNCH_PATH = '/programs/new-business-launch';
export const NEW_BUSINESS_LAUNCH_APPLY_PATH = '/programs/new-business-launch/apply';
export const NEW_BUSINESS_LAUNCH_RECEIVED_PATH = '/programs/new-business-launch/apply/received';
export const NEW_BUSINESS_LAUNCH_TERMS_PATH = '/programs/new-business-launch/terms';

export const NEW_BUSINESS_LAUNCH_ADMIN_PATH = '/programs/new-business-launch';
export const NEW_BUSINESS_LAUNCH_IMPACT_PATH = '/programs/new-business-launch/impact';

/** Stable Stripe Coupon id when LAUNCH_PROGRAM_STRIPE_COUPON_ID is unset. */
export const NEW_BUSINESS_LAUNCH_COUPON_ID = 'cs_nblp_starter_6mo';

export const NEW_BUSINESS_LAUNCH_AWARD_MONTHS = 6;
export const NEW_BUSINESS_LAUNCH_ELIGIBILITY_MONTHS = 12;
export const NEW_BUSINESS_LAUNCH_PROOF_MAX_BYTES = 5 * 1024 * 1024;
export const NEW_BUSINESS_LAUNCH_PROOF_BUCKET = 'launch_program_proofs';
export const NEW_BUSINESS_LAUNCH_SIGNED_URL_SECONDS = 120;

export const NEW_BUSINESS_LAUNCH_COUPON_METADATA = {
  program: 'new_business_launch',
  tier: 'starter',
  months: String(NEW_BUSINESS_LAUNCH_AWARD_MONTHS),
} as const;

export const LAUNCH_APPLICATION_STATUSES = [
  'submitted',
  'verified',
  'rejected',
  'winner',
  'alternate',
] as const;

export type LaunchApplicationStatus = (typeof LAUNCH_APPLICATION_STATUSES)[number];

export const LAUNCH_RUBRIC_CRITERIA = [
  {
    key: 'need',
    label: 'Need',
    detail: 'How much the free months would change whether this new business can operate.',
  },
  {
    key: 'plan_quality',
    label: 'Plan quality',
    detail:
      'Whether the plans answer is specific about services, pricing, and the next six months.',
  },
  {
    key: 'local_impact',
    label: 'Local impact',
    detail: 'Jobs, households, or commercial accounts the business expects to serve in its city.',
  },
] as const;

export type LaunchRubricKey = (typeof LAUNCH_RUBRIC_CRITERIA)[number]['key'];

export const LAUNCH_PROGRAM_FAQ = [
  {
    question: 'Is this a random drawing?',
    answer:
      'No. Each month the owner scores every complete application on need, plan quality, and local impact. The highest-scoring eligible business is the winner. There is no random drawing.',
  },
  {
    question: 'Who can apply?',
    answer:
      'A cleaning business registered with a U.S. state or the District of Columbia within the last 12 months. One open application per email address and per registration number each month. No purchase is required to apply.',
  },
  {
    question: 'What does the winner receive?',
    answer:
      'Six months of the Clean Scheduler Starter subscription at no charge. After those six months, Starter bills at the normal price unless the business cancels. The award is one per business.',
  },
  {
    question: 'What do winners need to do later?',
    answer:
      'Winners agree to a short check-in at 6 months and at 12 months about jobs added and customers served. A public testimonial is optional.',
  },
] as const;

export const US_STATE_CODES = [
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
] as const;

export type UsStateCode = (typeof US_STATE_CODES)[number];

const STATE_SET = new Set<string>(US_STATE_CODES);

export function isUsStateCode(value: string): value is UsStateCode {
  return STATE_SET.has(value);
}

export function utcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isRealUtcDate(iso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** Calendar months before an ISO date, clamping short months (Jan 31 minus 1 month is Feb 28/29). */
export function subtractUtcMonths(isoDate: string, months: number): string {
  if (!isRealUtcDate(isoDate) || !Number.isInteger(months)) {
    throw new Error('subtractUtcMonths needs a real UTC date and a whole number of months.');
  }
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const day = Number(isoDate.slice(8, 10));
  const anchor = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDay = new Date(
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const clamped = new Date(
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), Math.min(day, lastDay)),
  );
  return utcDateString(clamped);
}

export function addUtcMonths(isoDate: string, months: number): string {
  return subtractUtcMonths(isoDate, -months);
}

/** First day of the UTC month, stored as the application cycle. */
export function launchCycleMonth(now: Date): string {
  const iso = utcDateString(now);
  return `${iso.slice(0, 7)}-01`;
}

export function isLaunchCycleMonth(value: string): boolean {
  return isRealUtcDate(value) && value.endsWith('-01');
}

/**
 * Registered within the last 12 calendar months, including the anniversary day.
 * Future dates are not eligible. `todayUtc` and `formedOn` are YYYY-MM-DD.
 */
export function isFormationDateEligible(formedOn: string, todayUtc: string): boolean {
  if (!isRealUtcDate(formedOn) || !isRealUtcDate(todayUtc)) return false;
  if (formedOn > todayUtc) return false;
  const earliest = subtractUtcMonths(todayUtc, NEW_BUSINESS_LAUNCH_ELIGIBILITY_MONTHS);
  return formedOn >= earliest;
}

export function normalizeLaunchEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeRegistrationKey(value: string): string {
  return value.trim().toLowerCase();
}

export function launchStatusLabel(status: LaunchApplicationStatus): string {
  switch (status) {
    case 'submitted':
      return 'Submitted';
    case 'verified':
      return 'Verified';
    case 'rejected':
      return 'Rejected';
    case 'winner':
      return 'Winner';
    case 'alternate':
      return 'Alternate';
    default:
      return status;
  }
}
