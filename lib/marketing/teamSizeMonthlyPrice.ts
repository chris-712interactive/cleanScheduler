import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { MARKETING_PLAN_ORDER } from '@/lib/billing/marketingPlanCatalog';
import { PRODUCT_NAME } from '@/lib/legal/site';
import {
  COMPETITOR_PRICE_SNAPSHOTS,
  type CompetitorPriceSnapshot,
} from '@/lib/marketing/competitorListPrices';

export const TEAM_SIZE_SLIDER = {
  minCleaners: 1,
  maxCleaners: 20,
  defaultCleaners: 5,
  markedCleaners: [2, 5, 10, 15],
} as const;

export type TeamSizeVendorId = 'cleanScheduler' | 'jobber' | 'housecallPro' | 'zenmaid';

export type TeamSizePriceQuote =
  | {
      status: 'priced';
      monthlyUsd: number;
      planName: string;
      basis: string;
    }
  | {
      status: 'custom-quote' | 'not-published';
      detail: string;
    };

export type TeamSizePriceColumn = {
  id: TeamSizeVendorId;
  name: string;
  sourceUrl: string;
  quote: TeamSizePriceQuote;
};

const VENDOR_ORDER: readonly TeamSizeVendorId[] = [
  'cleanScheduler',
  'jobber',
  'housecallPro',
  'zenmaid',
];

type Candidate = {
  monthlyUsd: number;
  planName: string;
  includedUsers: number;
  extraUsers: number;
  extraUserMonthlyUsd: number | null;
  basis?: string;
};

export function assertCleanerCount(cleaners: number): void {
  if (!Number.isInteger(cleaners) || cleaners < 1) {
    throw new Error('Team size must be a positive whole number of cleaners.');
  }
}

export function formatMonthlyUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US')}/mo`;
}

export function teamSizePriceLabel(quote: TeamSizePriceQuote): string {
  if (quote.status === 'priced') return formatMonthlyUsd(quote.monthlyUsd);
  if (quote.status === 'custom-quote') return 'Custom quote';
  return 'Not published';
}

export function teamSizePriceSpoken(column: TeamSizePriceColumn): string {
  const { name, quote } = column;
  if (quote.status === 'priced') {
    return `${name}, ${quote.planName}, $${quote.monthlyUsd} per month, ${quote.basis}.`;
  }
  if (quote.status === 'custom-quote') {
    return `${name}, custom quote. ${quote.detail}`;
  }
  return `${name}, not published. ${quote.detail}`;
}

function userPhrase(count: number): string {
  return count === 1 ? '1 user' : `${count} users`;
}

function basisFor(candidate: Candidate): string {
  if (candidate.basis) return candidate.basis;
  if (candidate.extraUsers === 0) {
    return `${userPhrase(candidate.includedUsers)} included`;
  }
  const extras =
    candidate.extraUsers === 1 ? '1 extra user' : `${candidate.extraUsers} extra users`;
  return `${userPhrase(candidate.includedUsers)} included, plus ${extras} at $${candidate.extraUserMonthlyUsd}`;
}

function preferCandidate(current: Candidate | null, next: Candidate): Candidate {
  if (!current || next.monthlyUsd < current.monthlyUsd) return next;
  if (next.monthlyUsd > current.monthlyUsd) return current;
  if (next.extraUsers < current.extraUsers) return next;
  return current;
}

function fieldSeatBasis(seats: number | null): string {
  if (seats === null) return 'Unlimited field seats';
  if (seats === 1) return '1 field seat included';
  return `${seats} field seats included`;
}

/** Cheapest paid plan whose field seats cover this many cleaners. */
export function cleanSchedulerPriceForCleaners(cleaners: number): TeamSizePriceQuote {
  assertCleanerCount(cleaners);

  const fitting = MARKETING_PLAN_ORDER.map((tier) => PLATFORM_TIER_ENTITLEMENTS[tier]).filter(
    (plan) => {
      const seats = plan.limits.includedFieldSeats;
      return seats === null || seats >= cleaners;
    },
  );
  const cheapest = [...fitting].sort((a, b) => a.monthlyPriceUsd - b.monthlyPriceUsd)[0];
  if (!cheapest) {
    return { status: 'custom-quote', detail: 'No plan includes this many field seats.' };
  }

  return {
    status: 'priced',
    monthlyUsd: cheapest.monthlyPriceUsd,
    planName: cheapest.displayName,
    basis: fieldSeatBasis(cheapest.limits.includedFieldSeats),
  };
}

function snapshotById(id: Exclude<TeamSizeVendorId, 'cleanScheduler'>): CompetitorPriceSnapshot {
  const snapshot = COMPETITOR_PRICE_SNAPSHOTS.find((item) => item.id === id);
  if (!snapshot) {
    throw new Error(`Missing competitor snapshot: ${id}`);
  }
  return snapshot;
}

/**
 * Cheapest published monthly user tier that covers this many people.
 * Each cleaner counts as one published user. Unpublished per-user fees are
 * skipped. A contact-sales cap returns custom quote instead of an extra-user total.
 */
export function competitorPriceForCleaners(
  id: Exclude<TeamSizeVendorId, 'cleanScheduler'>,
  cleaners: number,
): TeamSizePriceQuote {
  assertCleanerCount(cleaners);
  const snapshot = snapshotById(id);

  if (snapshot.plans.length === 0) {
    return {
      status: 'not-published',
      detail: 'The pricing page does not list a price for a chosen team size.',
    };
  }

  if (snapshot.contactSalesAboveUsers !== null && cleaners > snapshot.contactSalesAboveUsers) {
    return {
      status: 'custom-quote',
      detail:
        snapshot.contactSalesDetail ??
        `${snapshot.contactSalesAboveUsers + 1} or more users: contact sales.`,
    };
  }

  let best: Candidate | null = null;
  for (const plan of snapshot.plans) {
    if (plan.offered === false) continue;
    const perMember = plan.perMember;
    if (perMember) {
      if (cleaners > perMember.maxTeamSize) continue;
      best = preferCandidate(best, {
        monthlyUsd: perMember.baseMonthlyUsd + perMember.perUserMonthlyUsd * cleaners,
        planName: plan.name,
        includedUsers: cleaners,
        extraUsers: 0,
        extraUserMonthlyUsd: perMember.perUserMonthlyUsd,
        basis: `${plan.name}: $${perMember.baseMonthlyUsd} + $${perMember.perUserMonthlyUsd} per team member`,
      });
      continue;
    }
    for (const tier of plan.userTiers) {
      if (tier.includedUsers >= cleaners) {
        best = preferCandidate(best, {
          monthlyUsd: tier.monthlyUsd,
          planName: plan.name,
          includedUsers: tier.includedUsers,
          extraUsers: 0,
          extraUserMonthlyUsd: plan.extraUserMonthlyUsd,
        });
        continue;
      }
      if (plan.extraUserMonthlyUsd === null) continue;
      const extraUsers = cleaners - tier.includedUsers;
      best = preferCandidate(best, {
        monthlyUsd: tier.monthlyUsd + extraUsers * plan.extraUserMonthlyUsd,
        planName: plan.name,
        includedUsers: tier.includedUsers,
        extraUsers,
        extraUserMonthlyUsd: plan.extraUserMonthlyUsd,
      });
    }
  }

  if (!best) {
    return { status: 'not-published', detail: 'No published plan lists this team size.' };
  }

  return {
    status: 'priced',
    monthlyUsd: best.monthlyUsd,
    planName: best.planName,
    basis: basisFor(best),
  };
}

export function monthlyPriceForTeamSize(
  id: TeamSizeVendorId,
  cleaners: number,
): TeamSizePriceQuote {
  if (id === 'cleanScheduler') return cleanSchedulerPriceForCleaners(cleaners);
  return competitorPriceForCleaners(id, cleaners);
}

export function teamSizePriceColumns(cleaners: number): TeamSizePriceColumn[] {
  assertCleanerCount(cleaners);
  return VENDOR_ORDER.map((id) => {
    if (id === 'cleanScheduler') {
      return {
        id,
        name: PRODUCT_NAME,
        sourceUrl: '/pricing',
        quote: cleanSchedulerPriceForCleaners(cleaners),
      };
    }
    const snapshot = snapshotById(id);
    return {
      id,
      name: snapshot.name,
      sourceUrl: snapshot.sourceUrl,
      quote: competitorPriceForCleaners(id, cleaners),
    };
  });
}
