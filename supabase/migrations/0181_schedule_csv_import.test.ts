import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { endSeriesBefore, openSeriesRrule } from '@/lib/schedule/recurringSeriesSplit';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0181_schedule_csv_import.sql'),
  'utf8',
);

describe('0181_schedule_csv_import.sql', () => {
  it('adds import markers and the reminder flag on visits and series', () => {
    expect(sql).toContain('alter table public.tenant_scheduled_visits');
    expect(sql).toContain('alter table public.recurring_appointment_rules');
    expect(sql).toContain('external_ref text');
    expect(sql).toContain('imported_at timestamptz');
    expect(sql).toContain('visit_reminders_enabled boolean not null default true');
    expect(sql).toContain('import_notes text');
    expect(sql).toContain('v_old.import_notes');
    expect(sql).toContain('v_old.imported_at');
    expect(sql).toContain('v_old.visit_reminders_enabled');
    expect(sql).toContain('security definer');
    expect(sql).toContain('set search_path = public');
    expect(sql).toContain(
      'grant execute on function public.split_recurring_series(uuid, uuid, jsonb) to service_role',
    );
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).toContain('anchor_starts_at');
    expect(sql).toContain("coalesce(property_id, '00000000-0000-0000-0000-000000000000'::uuid)");
    expect(sql).toContain("status <> 'cancelled'");
    expect(sql).toContain('v_old.imported_at');
  });

  it('keeps a this-and-future split outside the imported series unique key', () => {
    const original = 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1';
    const splitAt = '2027-02-01T16:00:00.000Z';
    const oldRrule = endSeriesBefore(original, splitAt);
    const newRrule = openSeriesRrule(original, splitAt, 'America/New_York');
    expect(oldRrule).not.toBe(newRrule);
    expect(oldRrule).toContain('UNTIL=');
    expect(sql).toContain('anchor_starts_at');
    expect(sql).toContain('where imported_at is not null and is_active');
  });
});
