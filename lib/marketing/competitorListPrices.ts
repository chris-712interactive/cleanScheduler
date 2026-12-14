/**
 * Monthly list prices copied from the competitor-watch snapshots.
 * Do not invent a tier, a per-user fee, or a team-size price.
 * Annual billing, annual-commitment monthly rates, and promotions are omitted.
 *
 * Jobber and Housecall Pro: checked 2026-12-14 (prices unchanged from the
 * 2026-11-23 baseline). ZenMaid per-cleaner amounts come from the pricing
 * calculator script checked the same day: base plus a per-member fee, for a
 * team of cleaners plus office managers, from 0 through 20.
 */

export type CompetitorUserTier = {
  includedUsers: number;
  /** Monthly list price, no annual commitment, USD. */
  monthlyUsd: number;
};

/** Base monthly price plus a fee for each person on the team. */
export type CompetitorPerMemberPrice = {
  baseMonthlyUsd: number;
  perUserMonthlyUsd: number;
  /** Largest team size this formula is published for. */
  maxTeamSize: number;
};

export type CompetitorPricedPlan = {
  name: string;
  userTiers: readonly CompetitorUserTier[];
  /**
   * Extra-user fee when the pricing page states one.
   * Null when that plan does not publish an extra-user price.
   */
  extraUserMonthlyUsd: number | null;
  /**
   * When set, the monthly price is `baseMonthlyUsd + perUserMonthlyUsd * team size`
   * instead of `userTiers`.
   */
  perMember?: CompetitorPerMemberPrice;
  /**
   * False when the formula is recorded but must not be shown.
   * Omitted means the plan is offered.
   */
  offered?: boolean;
};

/** A published monthly price that is not tied to a team size. */
export type CompetitorUntieredPlan = {
  name: string;
  monthlyUsd: number;
};

export type CompetitorPriceSnapshot = {
  id: 'jobber' | 'housecallPro' | 'zenmaid';
  name: string;
  sourceUrl: string;
  /** ISO date the public pricing page was checked. */
  checkedOn: string;
  /**
   * Headcount above this is contact sales.
   * Null when the snapshot does not publish that cap.
   */
  contactSalesAboveUsers: number | null;
  /** Shown for a team larger than `contactSalesAboveUsers`. */
  contactSalesDetail?: string;
  plans: readonly CompetitorPricedPlan[];
  /**
   * List prices that must not be used as a team-size estimate.
   */
  unpublishedTeamSizePlans: readonly CompetitorUntieredPlan[];
};

export const COMPETITOR_PRICE_SNAPSHOTS: readonly CompetitorPriceSnapshot[] = [
  {
    id: 'jobber',
    name: 'Jobber',
    sourceUrl: 'https://www.getjobber.com/pricing/',
    checkedOn: '2026-12-14',
    contactSalesAboveUsers: 15,
    plans: [
      {
        name: 'Core',
        extraUserMonthlyUsd: 29,
        userTiers: [{ includedUsers: 1, monthlyUsd: 49 }],
      },
      {
        name: 'Connect',
        extraUserMonthlyUsd: 29,
        userTiers: [
          { includedUsers: 1, monthlyUsd: 139 },
          { includedUsers: 5, monthlyUsd: 199 },
          { includedUsers: 10, monthlyUsd: 299 },
          { includedUsers: 15, monthlyUsd: 399 },
        ],
      },
      {
        name: 'Grow',
        extraUserMonthlyUsd: 29,
        userTiers: [
          { includedUsers: 1, monthlyUsd: 199 },
          { includedUsers: 5, monthlyUsd: 299 },
          { includedUsers: 10, monthlyUsd: 399 },
          { includedUsers: 15, monthlyUsd: 499 },
        ],
      },
      {
        name: 'Plus',
        extraUserMonthlyUsd: 29,
        userTiers: [
          { includedUsers: 5, monthlyUsd: 499 },
          { includedUsers: 10, monthlyUsd: 599 },
          { includedUsers: 15, monthlyUsd: 699 },
        ],
      },
    ],
    unpublishedTeamSizePlans: [],
  },
  {
    id: 'housecallPro',
    name: 'Housecall Pro',
    sourceUrl: 'https://www.housecallpro.com/pricing/',
    checkedOn: '2026-12-14',
    contactSalesAboveUsers: null,
    plans: [
      {
        name: 'Basic',
        extraUserMonthlyUsd: null,
        userTiers: [{ includedUsers: 1, monthlyUsd: 79 }],
      },
      {
        name: 'Essentials',
        extraUserMonthlyUsd: null,
        userTiers: [{ includedUsers: 5, monthlyUsd: 189 }],
      },
      {
        name: 'MAX',
        extraUserMonthlyUsd: 35,
        userTiers: [{ includedUsers: 8, monthlyUsd: 329 }],
      },
    ],
    unpublishedTeamSizePlans: [],
  },
  {
    id: 'zenmaid',
    name: 'ZenMaid',
    sourceUrl: 'https://get.zenmaid.com/pricing',
    checkedOn: '2026-12-14',
    contactSalesAboveUsers: 20,
    contactSalesDetail: '20+ team: contact ZenMaid',
    plans: [
      {
        name: 'Starter',
        extraUserMonthlyUsd: null,
        userTiers: [],
        perMember: { baseMonthlyUsd: 19, perUserMonthlyUsd: 4, maxTeamSize: 20 },
        // 40 appointments a month does not cover a multi-cleaner team.
        offered: false,
      },
      {
        name: 'Pro',
        extraUserMonthlyUsd: null,
        userTiers: [],
        perMember: { baseMonthlyUsd: 39, perUserMonthlyUsd: 14, maxTeamSize: 20 },
      },
      {
        name: 'Pro Max',
        extraUserMonthlyUsd: null,
        userTiers: [],
        perMember: { baseMonthlyUsd: 49, perUserMonthlyUsd: 24, maxTeamSize: 20 },
        // Still marked coming soon on the pricing page.
        offered: false,
      },
    ],
    unpublishedTeamSizePlans: [],
  },
];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function formatIsoDateLong(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid checkedOn date: ${isoDate}`);
  }
  const year = match[1];
  const month = Number(match[2]);
  const day = Number(match[3]);
  const monthName = MONTHS[month - 1];
  if (!year || !monthName || day < 1 || day > 31) {
    throw new Error(`Invalid checkedOn date: ${isoDate}`);
  }
  return `${monthName} ${day}, ${year}`;
}

/** One label when every snapshot shares a checked date, otherwise each date. */
export function competitorListPriceCheckedOnLabel(
  snapshots: readonly CompetitorPriceSnapshot[] = COMPETITOR_PRICE_SNAPSHOTS,
): string {
  const labels = [...new Set(snapshots.map((snapshot) => formatIsoDateLong(snapshot.checkedOn)))];
  const label = labels[0];
  if (!label) {
    throw new Error('No competitor pricing snapshots.');
  }
  return labels.length === 1 ? label : labels.join('; ');
}
