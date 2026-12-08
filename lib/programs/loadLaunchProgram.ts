import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildLaunchImpactRow,
  workspaceActive,
  workspaceSubscribed,
  type LaunchCheckinSnapshot,
} from '@/lib/programs/launchProgramImpact';
import type { LaunchImpactCsvRow } from '@/lib/programs/launchProgramCsv';
import { utcDateString } from '@/lib/programs/newBusinessLaunch';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;
type ApplicationRow = Database['public']['Tables']['launch_program_applications']['Row'];
type ScoreRow = Database['public']['Tables']['launch_program_scores']['Row'];

export type LaunchListItem = ApplicationRow & {
  score: ScoreRow | null;
};

export async function loadLaunchApplications(
  admin: Admin,
  cycleMonth: string,
): Promise<LaunchListItem[]> {
  const { data: applications } = await admin
    .from('launch_program_applications')
    .select('*')
    .eq('cycle_month', cycleMonth)
    .order('created_at', { ascending: false });
  const rows = applications ?? [];
  if (rows.length === 0) return [];
  const { data: scores } = await admin
    .from('launch_program_scores')
    .select('*')
    .in(
      'application_id',
      rows.map((row) => row.id),
    );
  const byId = new Map((scores ?? []).map((score) => [score.application_id, score]));
  return rows.map((row) => ({ ...row, score: byId.get(row.id) ?? null }));
}

export async function loadLaunchApplication(admin: Admin, id: string) {
  const { data: application } = await admin
    .from('launch_program_applications')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (!application) return null;
  const [{ data: score }, { data: award }] = await Promise.all([
    admin.from('launch_program_scores').select('*').eq('application_id', id).maybeSingle(),
    admin.from('launch_program_awards').select('*').eq('application_id', id).maybeSingle(),
  ]);
  return { application, score: score ?? null, award: award ?? null };
}

export async function loadLaunchPromotionCodeId(
  admin: Admin,
  tenantId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from('launch_program_awards')
    .select('promotion_code_id, applied_via')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error || !data) return null;
  if (data.applied_via !== 'promotion_code' || !data.promotion_code_id) return null;
  return data.promotion_code_id;
}

export async function loadLaunchImpactRows(
  admin: Admin,
  today = utcDateString(new Date()),
): Promise<LaunchImpactCsvRow[]> {
  const [{ data: applications }, { data: awards }] = await Promise.all([
    admin
      .from('launch_program_applications')
      .select('id, cycle_month, status, business_legal_name, email'),
    admin.from('launch_program_awards').select('*'),
  ]);
  const apps = applications ?? [];
  const awardRows = (awards ?? []).filter((row) => row.applied_via !== 'pending');
  const cycles = [...new Set(apps.map((row) => row.cycle_month))].sort();
  if (cycles.length === 0) return [];

  const tenantIds = [...new Set(awardRows.map((row) => row.tenant_id))];
  const awardIds = awardRows.map((row) => row.id);
  const [{ data: tenants }, { data: billing }, { data: checkins }] = await Promise.all([
    tenantIds.length
      ? admin.from('tenants').select('id, is_active').in('id', tenantIds)
      : Promise.resolve({ data: [] as { id: string; is_active: boolean }[] }),
    tenantIds.length
      ? admin
          .from('tenant_billing_accounts')
          .select('tenant_id, status, stripe_subscription_id')
          .in('tenant_id', tenantIds)
      : Promise.resolve({
          data: [] as {
            tenant_id: string;
            status: string;
            stripe_subscription_id: string | null;
          }[],
        }),
    awardIds.length
      ? admin
          .from('launch_program_checkins')
          .select(
            'award_id, months_after, jobs_added, customers_served, still_active, still_subscribed',
          )
          .in('award_id', awardIds)
      : Promise.resolve({
          data: [] as {
            award_id: string;
            months_after: number;
            jobs_added: number | null;
            customers_served: number | null;
            still_active: boolean;
            still_subscribed: boolean;
          }[],
        }),
  ]);

  const tenantById = new Map((tenants ?? []).map((row) => [row.id, row]));
  const billingByTenant = new Map((billing ?? []).map((row) => [row.tenant_id, row]));
  const checkinsByAward = new Map<string, LaunchCheckinSnapshot[]>();
  for (const row of checkins ?? []) {
    if (row.months_after !== 6 && row.months_after !== 12) continue;
    const list = checkinsByAward.get(row.award_id) ?? [];
    list.push({
      monthsAfter: row.months_after,
      jobsAdded: row.jobs_added,
      customersServed: row.customers_served,
      stillActive: row.still_active,
      stillSubscribed: row.still_subscribed,
    });
    checkinsByAward.set(row.award_id, list);
  }

  return cycles.map((cycle) => {
    const inCycle = apps.filter((row) => row.cycle_month === cycle);
    const winner = inCycle.find((row) => row.status === 'winner') ?? null;
    const award = winner
      ? (awardRows.find((row) => row.application_id === winner.id) ?? null)
      : null;
    const tenant = award ? tenantById.get(award.tenant_id) : undefined;
    const account = award ? billingByTenant.get(award.tenant_id) : undefined;
    return buildLaunchImpactRow({
      cycle,
      applicants: inCycle.length,
      winnerBusiness: winner?.business_legal_name ?? '',
      winnerEmail: winner?.email ?? '',
      awardStarts: award?.starts_on ?? null,
      liveActive: award
        ? workspaceActive({
            tenantIsActive: tenant?.is_active ?? false,
            billingStatus: account?.status ?? null,
          })
        : null,
      liveSubscribed: award
        ? workspaceSubscribed({
            stripeSubscriptionId: account?.stripe_subscription_id ?? null,
            billingStatus: account?.status ?? null,
          })
        : null,
      checkins: award ? (checkinsByAward.get(award.id) ?? []) : [],
      today,
    });
  });
}
