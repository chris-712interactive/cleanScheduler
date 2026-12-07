import type { SupabaseClient } from '@supabase/supabase-js';
import {
  findSeriesSlotConflict,
  seriesSlotConflictMessage,
  type SeriesSlotRule,
} from '@/lib/schedule/seriesSlotConflict';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export async function activeSeriesSlotConflict(
  admin: Admin,
  params: {
    tenantId: string;
    customerId: string;
    timeZone: string;
    candidate: SeriesSlotRule;
    /** Source series replaced by this change. Its current rows are not another series. */
    excludeRuleIds?: string[];
    /** A truncated source series that stays active, already excluded by id. */
    also?: SeriesSlotRule[];
    now?: Date;
  },
): Promise<string | null> {
  const { data, error } = await admin
    .from('recurring_appointment_rules')
    .select(
      'id, title, rrule_definition, anchor_starts_at, visit_duration_minutes, horizon_days, is_active',
    )
    .eq('tenant_id', params.tenantId)
    .eq('customer_id', params.customerId)
    .eq('is_active', true);
  if (error) return "Could not check this client's other series. Try again.";
  const excluded = new Set([params.candidate.id, ...(params.excludeRuleIds ?? [])]);
  const rows = (data ?? []).filter((row) => !excluded.has(row.id));
  const ruleIds = rows.map((row) => row.id);
  const skipsByRule = new Map<string, string[]>();
  if (ruleIds.length > 0) {
    const { data: skips, error: skipError } = await admin
      .from('recurring_appointment_occurrence_skips')
      .select('recurring_rule_id, starts_at')
      .in('recurring_rule_id', ruleIds);
    if (skipError) return "Could not check this client's other series. Try again.";
    for (const skip of skips ?? []) {
      const list = skipsByRule.get(skip.recurring_rule_id) ?? [];
      list.push(skip.starts_at);
      skipsByRule.set(skip.recurring_rule_id, list);
    }
  }

  const others: SeriesSlotRule[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    rruleDefinition: row.rrule_definition,
    anchorStartsAt: row.anchor_starts_at,
    durationMinutes: row.visit_duration_minutes ?? 120,
    horizonDays: row.horizon_days,
    skipStartsAt: skipsByRule.get(row.id) ?? [],
  }));
  for (const extra of params.also ?? []) {
    if (extra.id === params.candidate.id) continue;
    if (others.some((row) => row.id === extra.id)) continue;
    others.push(extra);
  }

  const conflict = findSeriesSlotConflict({
    candidate: params.candidate,
    others,
    timeZone: params.timeZone,
    now: params.now,
  });
  if (!conflict) return null;
  return seriesSlotConflictMessage(conflict.title);
}
