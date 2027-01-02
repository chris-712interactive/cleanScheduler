import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { easternYearMonth, isPayable } from '@/lib/commissions/calculate';
import { isMissingCommissionSchema } from '@/lib/commissions/schema';

type Admin = SupabaseClient<Database>;

export async function refreshCommissionStatement(
  admin: Admin,
  repUserId: string,
  year: number,
  month: number,
  now: Date = new Date(),
): Promise<string | null> {
  const existing = await admin
    .from('platform_commission_statements')
    .select('*')
    .eq('rep_user_id', repUserId)
    .eq('period_year', year)
    .eq('period_month', month)
    .maybeSingle();
  if (existing.error) {
    if (isMissingCommissionSchema(existing.error)) return null;
    throw new Error(existing.error.message);
  }
  if (existing.data?.status === 'paid') {
    return existing.data.id;
  }

  const { data: ledger, error } = await admin
    .from('platform_commission_ledger')
    .select('*')
    .eq('rep_user_id', repUserId);
  if (error) {
    if (isMissingCommissionSchema(error)) return null;
    throw new Error(error.message);
  }

  const rows = (ledger ?? []).filter((row) => {
    if (!isPayable(row.payable_at, now) && row.kind !== 'adjustment' && row.kind !== 'reversal') {
      const period = easternYearMonth(new Date(row.earned_at));
      return period.year === year && period.month === month;
    }
    const payablePeriod = easternYearMonth(new Date(row.payable_at));
    const earnedPeriod = easternYearMonth(new Date(row.earned_at));
    const inMonth =
      (payablePeriod.year === year && payablePeriod.month === month) ||
      (earnedPeriod.year === year && earnedPeriod.month === month);
    if (row.statement_id && existing.data && row.statement_id !== existing.data.id) {
      return false;
    }
    return inMonth || row.statement_id == null;
  });

  const monthRows = (ledger ?? []).filter((row) => {
    const earned = easternYearMonth(new Date(row.earned_at));
    const payable = easternYearMonth(new Date(row.payable_at));
    return (
      (earned.year === year && earned.month === month) ||
      (payable.year === year && payable.month === month) ||
      (row.statement_id == null &&
        (row.kind === 'reversal' || row.kind === 'adjustment' || row.kind === 'restoration') &&
        easternYearMonth(new Date(row.created_at)).year === year &&
        easternYearMonth(new Date(row.created_at)).month === month)
    );
  });

  const used = monthRows.length > 0 ? monthRows : rows;
  const total = used.reduce((sum, row) => sum + row.amount_cents, 0);

  let statementId = existing.data?.id ?? null;
  if (!statementId) {
    const inserted = await admin
      .from('platform_commission_statements')
      .insert({
        rep_user_id: repUserId,
        period_year: year,
        period_month: month,
        status: 'owed',
        total_cents: total,
      })
      .select('id')
      .maybeSingle();
    if (inserted.error) {
      if (inserted.error.code === '23505') {
        const again = await admin
          .from('platform_commission_statements')
          .select('id, status')
          .eq('rep_user_id', repUserId)
          .eq('period_year', year)
          .eq('period_month', month)
          .maybeSingle();
        statementId = again.data?.id ?? null;
      } else if (isMissingCommissionSchema(inserted.error)) {
        return null;
      } else {
        throw new Error(inserted.error.message);
      }
    } else {
      statementId = inserted.data?.id ?? null;
    }
  } else if (statementId) {
    await admin
      .from('platform_commission_statements')
      .update({ total_cents: total })
      .eq('id', statementId)
      .neq('status', 'paid');
  }

  if (statementId) {
    const ids = used.filter((row) => !row.statement_id).map((row) => row.id);
    if (ids.length > 0) {
      await admin
        .from('platform_commission_ledger')
        .update({ statement_id: statementId })
        .in('id', ids);
    }
  }
  return statementId;
}

export async function refreshOpenCommissionStatements(
  admin: Admin,
  now: Date = new Date(),
): Promise<number> {
  const { data, error } = await admin
    .from('platform_commission_attributions')
    .select('rep_user_id');
  if (error) {
    if (isMissingCommissionSchema(error)) return 0;
    throw new Error(error.message);
  }
  const reps = [...new Set((data ?? []).map((row) => row.rep_user_id))];
  const current = easternYearMonth(now);
  let count = 0;
  for (const rep of reps) {
    await refreshCommissionStatement(admin, rep, current.year, current.month, now);
    const prevMonth = current.month === 1 ? 12 : current.month - 1;
    const prevYear = current.month === 1 ? current.year - 1 : current.year;
    await refreshCommissionStatement(admin, rep, prevYear, prevMonth, now);
    count += 1;
  }
  return count;
}
