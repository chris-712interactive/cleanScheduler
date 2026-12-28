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
    expect(sql).toContain('Do not apply it from an agent');
  });
});
