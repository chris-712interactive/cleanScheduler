import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';
import { createAdminClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/database.types';
import { recurringOccurrencesToInsert } from '@/lib/schedule/recurringOccurrencePlan';

type RuleRow = Database['public']['Tables']['recurring_appointment_rules']['Row'];

/**
 * Materializes `tenant_scheduled_visits` for every active recurring rule into
 * the next `horizon_days` window. Occurrences expand in the tenant timezone so
 * the wall clock stays fixed across DST, then are stored as UTC. Inserts only.
 * A visit or skip already saved for that occurrence, including one stored on
 * the old UTC grid, is left unchanged and is not inserted again. Idempotent per
 * (recurring_rule_id, starts_at). Does not email. A series create, change, or
 * cancel sends one customer summary from the office action. Each generated
 * occurrence stays silent.
 */
export async function materializeRecurringVisitsForAllTenants(): Promise<{
  rules: number;
  inserted: number;
  skippedDuplicates: number;
  errors: string[];
}> {
  const admin = createAdminClient();
  const errors: string[] = [];
  let inserted = 0;
  let skippedDuplicates = 0;

  const { data: rules, error } = await admin
    .from('recurring_appointment_rules')
    .select('*')
    .eq('is_active', true);
  if (error) {
    throw new Error(error.message);
  }

  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const ruleRows = (rules ?? []) as RuleRow[];
  const timeZoneByTenant = new Map<string, string>();
  const tenantIds = [...new Set(ruleRows.map((rule) => rule.tenant_id))];
  if (tenantIds.length > 0) {
    const { data: tenants, error: tenantError } = await admin
      .from('tenants')
      .select('id, timezone')
      .in('id', tenantIds);
    if (tenantError) throw new Error(tenantError.message);
    for (const tenant of tenants ?? []) {
      const zone = tenant.timezone?.trim();
      if (zone) timeZoneByTenant.set(tenant.id, zone);
    }
  }

  for (const raw of ruleRows) {
    try {
      const anchor = new Date(raw.anchor_starts_at);
      const def = raw.rrule_definition.trim();
      if (!def) {
        errors.push(`${raw.id}: empty rrule_definition`);
        continue;
      }
      const horizon = Math.min(120, Math.max(1, raw.horizon_days ?? 60));
      const until = new Date(from.getTime());
      until.setUTCDate(until.getUTCDate() + horizon);
      const timeZone = timeZoneByTenant.get(raw.tenant_id) ?? DEFAULT_TENANT_TIMEZONE;
      const windowStart = new Date(from.getTime() - 2 * 86_400_000).toISOString();
      const windowEnd = new Date(until.getTime() + 2 * 86_400_000).toISOString();
      const [{ data: existingVisits, error: visitError }, { data: skips, error: skipError }] =
        await Promise.all([
          admin
            .from('tenant_scheduled_visits')
            .select('starts_at')
            .eq('tenant_id', raw.tenant_id)
            .eq('recurring_rule_id', raw.id)
            .gte('starts_at', windowStart)
            .lte('starts_at', windowEnd),
          admin
            .from('recurring_appointment_occurrence_skips')
            .select('starts_at')
            .eq('recurring_rule_id', raw.id)
            .gte('starts_at', windowStart)
            .lte('starts_at', windowEnd),
        ]);
      if (visitError) {
        errors.push(`${raw.id}: ${visitError.message}`);
        continue;
      }
      if (skipError) {
        errors.push(`${raw.id}: ${skipError.message}`);
        continue;
      }
      const plan = recurringOccurrencesToInsert({
        rruleDefinition: def,
        anchorStartsAt: anchor.toISOString(),
        timeZone,
        from,
        until,
        existingStartsAt: (existingVisits ?? []).map((row) => row.starts_at),
        skippedStartsAt: (skips ?? []).map((row) => row.starts_at),
      });
      skippedDuplicates += plan.skippedDuplicates;
      const durMs = (raw.visit_duration_minutes ?? 120) * 60 * 1000;

      for (const startsAt of plan.insertStartsAt) {
        const endsAt = new Date(new Date(startsAt).getTime() + durMs).toISOString();

        const { error: insErr } = await admin.from('tenant_scheduled_visits').insert({
          tenant_id: raw.tenant_id,
          customer_id: raw.customer_id,
          property_id: raw.property_id,
          quote_id: raw.quote_id ?? null,
          expected_amount_cents: raw.expected_amount_cents ?? null,
          title: raw.title?.trim() || 'Recurring visit',
          starts_at: startsAt,
          ends_at: endsAt,
          status: 'scheduled',
          notes: 'Generated from recurring rule',
          recurring_rule_id: raw.id,
        });

        if (insErr?.code === '23505') {
          skippedDuplicates += 1;
          continue;
        }
        if (insErr) {
          errors.push(`${raw.id} @ ${startsAt}: ${insErr.message}`);
          continue;
        }
        inserted += 1;
      }
    } catch (e) {
      errors.push(`${raw.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return { rules: rules?.length ?? 0, inserted, skippedDuplicates, errors };
}
