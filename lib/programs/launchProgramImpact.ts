import { addUtcMonths } from '@/lib/programs/newBusinessLaunch';
import type { LaunchImpactCsvRow } from '@/lib/programs/launchProgramCsv';

export type LaunchCheckinSnapshot = {
  monthsAfter: 6 | 12;
  jobsAdded: number | null;
  customersServed: number | null;
  stillActive: boolean;
  stillSubscribed: boolean;
};

export type LaunchImpactSource = {
  cycle: string;
  applicants: number;
  winnerBusiness: string;
  winnerEmail: string;
  awardStarts: string | null;
  liveActive: boolean | null;
  liveSubscribed: boolean | null;
  checkins: LaunchCheckinSnapshot[];
  today: string;
};

function yesNo(value: boolean): string {
  return value ? 'Yes' : 'No';
}

function milestoneFields(
  source: LaunchImpactSource,
  months: 6 | 12,
): { active: string; subscribed: string; jobs: string; customers: string } {
  if (!source.awardStarts) {
    return { active: '', subscribed: '', jobs: '', customers: '' };
  }
  const milestoneOn = addUtcMonths(source.awardStarts, months);
  if (source.today < milestoneOn) {
    return { active: 'Pending', subscribed: 'Pending', jobs: '', customers: '' };
  }
  const checkin = source.checkins.find((row) => row.monthsAfter === months);
  if (checkin) {
    return {
      active: yesNo(checkin.stillActive),
      subscribed: yesNo(checkin.stillSubscribed),
      jobs: checkin.jobsAdded == null ? '' : String(checkin.jobsAdded),
      customers: checkin.customersServed == null ? '' : String(checkin.customersServed),
    };
  }
  if (source.liveActive == null || source.liveSubscribed == null) {
    return { active: 'Not recorded', subscribed: 'Not recorded', jobs: '', customers: '' };
  }
  return {
    active: yesNo(source.liveActive),
    subscribed: yesNo(source.liveSubscribed),
    jobs: '',
    customers: '',
  };
}

export function buildLaunchImpactRow(source: LaunchImpactSource): LaunchImpactCsvRow {
  const at6 = milestoneFields(source, 6);
  const at12 = milestoneFields(source, 12);
  return {
    cycle: source.cycle.slice(0, 7),
    applicants: source.applicants,
    winnerBusiness: source.winnerBusiness,
    winnerEmail: source.winnerEmail,
    awardStarts: source.awardStarts ?? '',
    awardEnds: source.awardStarts ? addUtcMonths(source.awardStarts, 6) : '',
    activeAt6: at6.active,
    subscribedAt6: at6.subscribed,
    jobsAddedAt6: at6.jobs,
    customersServedAt6: at6.customers,
    activeAt12: at12.active,
    subscribedAt12: at12.subscribed,
    jobsAddedAt12: at12.jobs,
    customersServedAt12: at12.customers,
  };
}

export function workspaceSubscribed(input: {
  stripeSubscriptionId: string | null;
  billingStatus: string | null;
}): boolean {
  if (!input.stripeSubscriptionId) return false;
  return (
    input.billingStatus === 'active' ||
    input.billingStatus === 'past_due' ||
    input.billingStatus === 'trialing'
  );
}

export function workspaceActive(input: {
  tenantIsActive: boolean;
  billingStatus: string | null;
}): boolean {
  return input.tenantIsActive && input.billingStatus !== 'canceled' && input.billingStatus != null;
}
