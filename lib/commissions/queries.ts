import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { easternYearMonth, isPayable } from '@/lib/commissions/calculate';
import { isMissingCommissionSchema } from '@/lib/commissions/schema';
import { refreshCommissionStatement } from '@/lib/commissions/statements';
import { rowsToCsv } from '@/lib/reports/toCsv';

type Admin = SupabaseClient<Database>;

export type CommissionLedgerRow = Database['public']['Tables']['platform_commission_ledger']['Row'];
export type CommissionStatementRow =
  Database['public']['Tables']['platform_commission_statements']['Row'];
export type CommissionAttributionRow =
  Database['public']['Tables']['platform_commission_attributions']['Row'];

export async function loadCommissionAttributionForLead(
  admin: Admin,
  leadId: string,
): Promise<CommissionAttributionRow | null> {
  const { data, error } = await admin
    .from('platform_commission_attributions')
    .select('*')
    .eq('lead_id', leadId)
    .maybeSingle();
  if (error) {
    if (isMissingCommissionSchema(error)) return null;
    throw new Error(error.message);
  }
  return data;
}

export async function listCommissionStatements(
  admin: Admin,
  params: { repUserId?: string | null; isAdmin: boolean },
): Promise<CommissionStatementRow[]> {
  let query = admin
    .from('platform_commission_statements')
    .select('*')
    .order('period_year', { ascending: false })
    .order('period_month', { ascending: false });
  if (!params.isAdmin) {
    if (!params.repUserId) return [];
    query = query.eq('rep_user_id', params.repUserId);
  } else if (params.repUserId) {
    query = query.eq('rep_user_id', params.repUserId);
  }
  const { data, error } = await query;
  if (error) {
    if (isMissingCommissionSchema(error)) return [];
    throw new Error(error.message);
  }
  return data ?? [];
}

export async function loadCommissionStatementDetail(
  admin: Admin,
  statementId: string,
  params: { viewerUserId: string; isAdmin: boolean },
): Promise<{ statement: CommissionStatementRow; lines: CommissionLedgerRow[] } | null> {
  const { data: statement, error } = await admin
    .from('platform_commission_statements')
    .select('*')
    .eq('id', statementId)
    .maybeSingle();
  if (error) {
    if (isMissingCommissionSchema(error)) return null;
    throw new Error(error.message);
  }
  if (!statement) return null;
  if (!params.isAdmin && statement.rep_user_id !== params.viewerUserId) return null;

  const { data: lines, error: lineError } = await admin
    .from('platform_commission_ledger')
    .select('*')
    .eq('statement_id', statementId)
    .order('earned_at', { ascending: true });
  if (lineError) throw new Error(lineError.message);
  const visible = (lines ?? []).filter(
    (row) => params.isAdmin || row.rep_user_id === params.viewerUserId,
  );
  return { statement, lines: visible };
}

export async function loadCommissionMonthSummary(
  admin: Admin,
  params: { repUserId: string; isAdmin: boolean; now?: Date },
): Promise<{ pendingCents: number; payableCents: number; statementId: string | null }> {
  const now = params.now ?? new Date();
  const period = easternYearMonth(now);
  const statementId = await refreshCommissionStatement(
    admin,
    params.repUserId,
    period.year,
    period.month,
    now,
  );
  let query = admin
    .from('platform_commission_ledger')
    .select('amount_cents, payable_at, earned_at');
  if (!params.isAdmin) query = query.eq('rep_user_id', params.repUserId);
  else query = query.eq('rep_user_id', params.repUserId);
  const { data, error } = await query;
  if (error) {
    if (isMissingCommissionSchema(error)) {
      return { pendingCents: 0, payableCents: 0, statementId };
    }
    throw new Error(error.message);
  }
  let pendingCents = 0;
  let payableCents = 0;
  for (const row of data ?? []) {
    const earned = easternYearMonth(new Date(row.earned_at));
    if (earned.year !== period.year || earned.month !== period.month) continue;
    if (isPayable(row.payable_at, now)) payableCents += row.amount_cents;
    else pendingCents += row.amount_cents;
  }
  return { pendingCents, payableCents, statementId };
}

export function commissionStatementCsv(
  statement: CommissionStatementRow,
  lines: CommissionLedgerRow[],
): string {
  return rowsToCsv(
    [
      { key: 'company', header: 'Company', format: (row) => row.company_name ?? '' },
      { key: 'date', header: 'Date', format: (row) => row.earned_at.slice(0, 10) },
      {
        key: 'payment',
        header: 'Payment',
        format: (row) => ((row.basis_cents ?? 0) / 100).toFixed(2),
      },
      {
        key: 'rate',
        header: 'Rate',
        format: (row) => (row.rate_bps != null ? `${(row.rate_bps / 100).toFixed(2)}%` : ''),
      },
      {
        key: 'commission',
        header: 'Commission',
        format: (row) => (row.amount_cents / 100).toFixed(2),
      },
      { key: 'kind', header: 'Type', format: (row) => row.kind },
      { key: 'reason', header: 'Reason', format: (row) => row.reason ?? '' },
      {
        key: 'status',
        header: 'Statement status',
        format: () => statement.status,
      },
    ],
    lines,
  );
}

export function formatCommissionUsd(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}
