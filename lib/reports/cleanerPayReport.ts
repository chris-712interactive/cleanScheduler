import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import { formatUsdFromCents } from '@/lib/format/money';
import { computeEmployeeCompensationTotals } from '@/lib/reports/compensationPayout';
import type { ReportSummaryLine } from '@/lib/reports/types';
import { cleanerPayRateMissing } from '@/lib/reports/cleanerPayMissingRate';

export type CleanerPayType = 'hourly' | 'per_job' | 'commission';
export type CleanerPayPeriodStatus = 'open' | 'approved' | 'paid';

export interface CleanerPayProfile {
  userId: string;
  payType: CleanerPayType;
  hourlyRateCents: number;
  flatPerJobCents: number;
  commissionBps: number;
}

export interface CleanerPayVisit {
  visitId: string;
  startsAt: string;
  endsAt: string;
  checkedInAt: string | null;
  completedAt: string | null;
  /** Index 0 is the first assignee and receives leftover cents. */
  assigneeUserIds: string[];
  basisCents: number;
  tipCents: number;
}

export interface CleanerPayRuleTotals {
  commissionCents: number;
  flatCents: number;
  tipSplitCents: number;
}

export interface CleanerPayLine {
  userId: string;
  employeeName: string;
  jobs: number;
  hours: number;
  estimated: boolean;
  missingRate: boolean;
  hourlyCents: number;
  flatCents: number;
  commissionCents: number;
  tipCents: number;
  totalCents: number;
}

export interface CleanerPayPeriodState {
  id: string | null;
  status: CleanerPayPeriodStatus | 'unsaved';
  locked: boolean;
  periodStart: string;
  periodEnd: string;
}

export interface CleanerPayReportResult {
  rows: CleanerPayLine[];
  summary: ReportSummaryLine[];
  period: CleanerPayPeriodState;
}

const PAY_TYPES = new Set<CleanerPayType>(['hourly', 'per_job', 'commission']);

/** Whole cents. The first share receives every leftover cent. */
export function splitWholeCents(totalCents: number, count: number): number[] {
  if (count <= 0) return [];
  const safe = Math.max(0, Math.trunc(totalCents));
  const base = Math.floor(safe / count);
  const leftover = safe - base * count;
  return Array.from({ length: count }, (_, index) => base + (index === 0 ? leftover : 0));
}

export function visitPayDuration(visit: {
  startsAt: string;
  endsAt: string;
  checkedInAt: string | null;
  completedAt: string | null;
}): { milliseconds: number; estimated: boolean } {
  if (visit.checkedInAt && visit.completedAt) {
    const actual = new Date(visit.completedAt).getTime() - new Date(visit.checkedInAt).getTime();
    if (Number.isFinite(actual) && actual > 0) {
      return { milliseconds: actual, estimated: false };
    }
  }
  const scheduled = new Date(visit.endsAt).getTime() - new Date(visit.startsAt).getTime();
  return {
    milliseconds: Number.isFinite(scheduled) ? Math.max(0, scheduled) : 0,
    estimated: true,
  };
}

export function payPeriodIsLocked(status: CleanerPayPeriodStatus | 'unsaved' | null): boolean {
  return status === 'approved' || status === 'paid';
}

export function nextPayPeriodStatus(
  current: CleanerPayPeriodStatus | 'unsaved',
  action: 'approve' | 'mark_paid',
): 'approved' | 'paid' | 'rejected' {
  if (action === 'approve') {
    return current === 'open' || current === 'unsaved' ? 'approved' : 'rejected';
  }
  return current === 'approved' ? 'paid' : 'rejected';
}

export function orderAssigneeIds(
  assignees: { userId: string; createdAt: string | null }[],
): string[] {
  return [...assignees]
    .sort((a, b) => {
      const created = (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
      if (created !== 0) return created;
      return a.userId.localeCompare(b.userId);
    })
    .map((assignee) => assignee.userId);
}

function profileFor(profiles: Map<string, CleanerPayProfile>, userId: string): CleanerPayProfile {
  return (
    profiles.get(userId) ?? {
      userId,
      payType: 'hourly',
      hourlyRateCents: 0,
      flatPerJobCents: 0,
      commissionBps: 0,
    }
  );
}

function wageForShare(
  profile: CleanerPayProfile,
  shareMs: number,
  basisShareCents: number,
): { hourlyCents: number; flatCents: number; commissionCents: number } {
  if (profile.payType === 'hourly') {
    return {
      hourlyCents: Math.round((shareMs / 3_600_000) * Math.max(0, profile.hourlyRateCents)),
      flatCents: 0,
      commissionCents: 0,
    };
  }
  if (profile.payType === 'per_job') {
    return {
      hourlyCents: 0,
      flatCents: Math.max(0, Math.trunc(profile.flatPerJobCents)),
      commissionCents: 0,
    };
  }
  const bps = Math.max(0, Math.trunc(profile.commissionBps));
  return {
    hourlyCents: 0,
    flatCents: 0,
    commissionCents: Math.round((Math.max(0, basisShareCents) * bps) / 10_000),
  };
}

export function buildCleanerPayLines(input: {
  visits: CleanerPayVisit[];
  profiles: CleanerPayProfile[];
  ruleTotals?: Map<string, CleanerPayRuleTotals>;
  names?: Map<string, string>;
}): CleanerPayLine[] {
  const profiles = new Map(input.profiles.map((profile) => [profile.userId, profile]));
  const acc = new Map<
    string,
    {
      jobs: number;
      milliseconds: number;
      estimated: boolean;
      hourlyCents: number;
      flatCents: number;
      commissionCents: number;
      tipCents: number;
    }
  >();

  const touch = (userId: string) => {
    const row = acc.get(userId) ?? {
      jobs: 0,
      milliseconds: 0,
      estimated: false,
      hourlyCents: 0,
      flatCents: 0,
      commissionCents: 0,
      tipCents: 0,
    };
    acc.set(userId, row);
    return row;
  };

  for (const visit of input.visits) {
    const assignees = visit.assigneeUserIds.filter(Boolean);
    if (assignees.length === 0) continue;
    const duration = visitPayDuration(visit);
    const timeShares = splitWholeCents(duration.milliseconds, assignees.length);
    const basisShares = splitWholeCents(Math.max(0, visit.basisCents), assignees.length);
    const tipShares = splitWholeCents(Math.max(0, visit.tipCents), assignees.length);

    assignees.forEach((userId, index) => {
      const row = touch(userId);
      const profile = profileFor(profiles, userId);
      const wage = wageForShare(profile, timeShares[index] ?? 0, basisShares[index] ?? 0);
      row.jobs += 1;
      row.milliseconds += timeShares[index] ?? 0;
      row.estimated = row.estimated || duration.estimated;
      row.hourlyCents += wage.hourlyCents;
      row.flatCents += wage.flatCents;
      row.commissionCents += wage.commissionCents;
      row.tipCents += tipShares[index] ?? 0;
    });
  }

  for (const [userId, rules] of input.ruleTotals ?? []) {
    const row = touch(userId);
    row.commissionCents += Math.max(0, Math.trunc(rules.commissionCents));
    row.flatCents += Math.max(0, Math.trunc(rules.flatCents));
    row.tipCents += Math.max(0, Math.trunc(rules.tipSplitCents));
  }

  return [...acc.entries()]
    .map(([userId, row]) => {
      const hourlyCents = row.hourlyCents;
      const flatCents = row.flatCents;
      const commissionCents = row.commissionCents;
      const tipCents = row.tipCents;
      return {
        userId,
        employeeName: input.names?.get(userId)?.trim() || 'Team member',
        jobs: row.jobs,
        hours: Math.round((row.milliseconds / 3_600_000) * 100) / 100,
        estimated: row.estimated,
        missingRate: cleanerPayRateMissing(profiles.get(userId)),
        hourlyCents,
        flatCents,
        commissionCents,
        tipCents,
        totalCents: hourlyCents + flatCents + commissionCents + tipCents,
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents || a.employeeName.localeCompare(b.employeeName));
}

export function resolveLockedCleanerPay(input: {
  status: CleanerPayPeriodStatus | 'unsaved';
  snapshot: CleanerPayLine[] | null;
  live: CleanerPayLine[];
}): { locked: boolean; rows: CleanerPayLine[] } {
  const locked = payPeriodIsLocked(input.status);
  if (locked && input.snapshot && input.snapshot.length > 0) {
    return { locked: true, rows: input.snapshot };
  }
  return { locked, rows: input.live };
}

function isPayType(value: string): value is CleanerPayType {
  return PAY_TYPES.has(value as CleanerPayType);
}

export function parseCleanerPaySnapshot(raw: unknown): CleanerPayLine[] | null {
  if (!Array.isArray(raw)) return null;
  const rows: CleanerPayLine[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const row = entry as Partial<CleanerPayLine>;
    if (typeof row.userId !== 'string' || typeof row.totalCents !== 'number') return null;
    rows.push({
      userId: row.userId,
      employeeName: typeof row.employeeName === 'string' ? row.employeeName : 'Team member',
      jobs: Number(row.jobs) || 0,
      hours: Number(row.hours) || 0,
      estimated: Boolean(row.estimated),
      missingRate: Boolean(row.missingRate),
      hourlyCents: Number(row.hourlyCents) || 0,
      flatCents: Number(row.flatCents) || 0,
      commissionCents: Number(row.commissionCents) || 0,
      tipCents: Number(row.tipCents) || 0,
      totalCents: Number(row.totalCents) || 0,
    });
  }
  return rows;
}

function summaryFor(rows: CleanerPayLine[], period: CleanerPayPeriodState): ReportSummaryLine[] {
  const total = rows.reduce((sum, row) => sum + row.totalCents, 0);
  const hours = rows.reduce((sum, row) => sum + row.hours, 0);
  const estimated = rows.some((row) => row.estimated);
  return [
    { label: 'Team members', value: String(rows.length) },
    { label: 'Hours', value: hours.toFixed(2) },
    { label: 'Pay', value: formatUsdFromCents(total) },
    { label: 'Period', value: period.locked ? period.status : 'open' },
    { label: 'Hours source', value: estimated ? 'Includes estimated' : 'Checked in' },
  ];
}

function dateFromIso(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

type Admin = SupabaseClient<Database>;

export async function computeLiveCleanerPayLines(
  db: Admin,
  tenantId: string,
  fromIso: string | null,
  toIso: string | null,
): Promise<CleanerPayLine[]> {
  let visitQuery = db
    .from('tenant_scheduled_visits')
    .select(
      `
      id,
      starts_at,
      ends_at,
      checked_in_at,
      completed_at,
      completion_collected_amount_cents,
      completion_invoice_id,
      tenant_scheduled_visit_assignees ( user_id, created_at )
    `,
    )
    .eq('tenant_id', tenantId)
    .eq('status', 'completed');

  if (fromIso) visitQuery = visitQuery.gte('completed_at', fromIso);
  if (toIso) visitQuery = visitQuery.lte('completed_at', toIso);

  const [visitsRes, compensation, profilesRes] = await Promise.all([
    visitQuery,
    computeEmployeeCompensationTotals(db, tenantId, fromIso, toIso),
    db
      .from('tenant_member_pay_profiles')
      .select('user_id, pay_type, hourly_rate_cents, flat_per_job_cents, commission_bps')
      .eq('tenant_id', tenantId),
  ]);

  const visits = visitsRes.data ?? [];
  const visitIds = visits.map((visit) => visit.id);
  const tipByVisit = new Map<string, number>();
  if (visitIds.length > 0) {
    const { data: tips } = await db
      .from('tenant_visit_tips')
      .select('visit_id, amount_cents')
      .eq('tenant_id', tenantId)
      .in('visit_id', visitIds);
    for (const tip of tips ?? []) {
      tipByVisit.set(tip.visit_id, (tipByVisit.get(tip.visit_id) ?? 0) + tip.amount_cents);
    }
  }

  const invoiceIds = visits
    .map((visit) => visit.completion_invoice_id)
    .filter((id): id is string => Boolean(id));
  const invoiceAmount = new Map<string, number>();
  if (invoiceIds.length > 0) {
    const { data: invoices } = await db
      .from('tenant_invoices')
      .select('id, amount_cents')
      .eq('tenant_id', tenantId)
      .in('id', invoiceIds);
    for (const invoice of invoices ?? []) {
      invoiceAmount.set(invoice.id, invoice.amount_cents);
    }
  }

  const profiles: CleanerPayProfile[] = [];
  for (const row of profilesRes.data ?? []) {
    if (!isPayType(row.pay_type)) continue;
    profiles.push({
      userId: row.user_id,
      payType: row.pay_type,
      hourlyRateCents: row.hourly_rate_cents,
      flatPerJobCents: row.flat_per_job_cents,
      commissionBps: row.commission_bps,
    });
  }

  const payVisits: CleanerPayVisit[] = visits.map((visit) => {
    const basis =
      visit.completion_collected_amount_cents ??
      (visit.completion_invoice_id ? invoiceAmount.get(visit.completion_invoice_id) : undefined) ??
      0;
    return {
      visitId: visit.id,
      startsAt: visit.starts_at,
      endsAt: visit.ends_at,
      checkedInAt: visit.checked_in_at,
      completedAt: visit.completed_at,
      assigneeUserIds: orderAssigneeIds(
        (visit.tenant_scheduled_visit_assignees ?? []).map((assignee) => ({
          userId: assignee.user_id,
          createdAt: assignee.created_at,
        })),
      ),
      basisCents: Math.max(0, basis),
      tipCents: tipByVisit.get(visit.id) ?? 0,
    };
  });

  const userIds = new Set<string>();
  for (const visit of payVisits) {
    for (const userId of visit.assigneeUserIds) userIds.add(userId);
  }
  for (const userId of compensation.keys()) userIds.add(userId);

  const names = new Map<string, string>();
  if (userIds.size > 0) {
    const { data: people } = await db
      .from('user_profiles')
      .select('user_id, display_name')
      .in('user_id', [...userIds]);
    for (const person of people ?? []) {
      names.set(person.user_id, person.display_name?.trim() || 'Team member');
    }
  }

  const ruleTotals = new Map<string, CleanerPayRuleTotals>();
  for (const [userId, totals] of compensation) {
    ruleTotals.set(userId, {
      commissionCents: totals.commissionCents,
      flatCents: totals.flatCents,
      tipSplitCents: totals.tipSplitCents,
    });
  }

  return buildCleanerPayLines({ visits: payVisits, profiles, ruleTotals, names });
}

export async function runCleanerPayReport(
  db: Admin,
  tenantId: string,
  fromIso: string | null,
  toIso: string | null,
): Promise<CleanerPayReportResult> {
  const periodStart = dateFromIso(fromIso);
  const periodEnd = dateFromIso(toIso);
  let stored: {
    id: string;
    status: string;
    snapshot: Json;
  } | null = null;

  if (periodStart && periodEnd) {
    const { data } = await db
      .from('tenant_pay_periods')
      .select('id, status, snapshot')
      .eq('tenant_id', tenantId)
      .eq('period_start', periodStart)
      .eq('period_end', periodEnd)
      .maybeSingle();
    stored = data;
  }

  const status: CleanerPayPeriodState['status'] =
    stored?.status === 'approved' || stored?.status === 'paid' || stored?.status === 'open'
      ? stored.status
      : 'unsaved';
  const period: CleanerPayPeriodState = {
    id: stored?.id ?? null,
    status,
    locked: payPeriodIsLocked(status),
    periodStart,
    periodEnd,
  };

  const live = period.locked ? [] : await computeLiveCleanerPayLines(db, tenantId, fromIso, toIso);
  const snapshot = parseCleanerPaySnapshot(stored?.snapshot);
  const resolved = resolveLockedCleanerPay({
    status,
    snapshot,
    live,
  });

  return {
    rows: resolved.rows,
    summary: summaryFor(resolved.rows, { ...period, locked: resolved.locked }),
    period: { ...period, locked: resolved.locked },
  };
}
