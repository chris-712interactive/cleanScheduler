import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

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
    expect(sql).not.toContain('recurring_appointment_rules_imported_series_uidx');
    expect(sql).not.toContain('tenant_scheduled_visits_imported_one_off_uidx');
  });
});
