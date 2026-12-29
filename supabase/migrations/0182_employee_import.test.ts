import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0182_employee_import.sql'),
  'utf8',
);

describe('0182_employee_import.sql', () => {
  it('adds the imported employee roster and cleaner assignment columns', () => {
    expect(sql).toContain('create table if not exists public.tenant_imported_employees');
    expect(sql).toContain('phone_lookup_hash text');
    expect(sql).toContain('imported_cleaner_value text');
    expect(sql).toContain('imported_employee_ids text');
    expect(sql).toContain('imported_roster_ids uuid[]');
    expect(sql).toContain('imported_assignee_user_ids uuid[]');
    expect(sql).toContain('imported_assignment_applied_at timestamptz');
    expect(sql).toContain('is_tenant_office_member(tenant_id)');
    expect(sql).toContain(
      'grant select on table public.tenant_imported_employees to authenticated',
    );
    expect(sql).not.toContain(
      'grant select, insert, update, delete on table public.tenant_imported_employees to authenticated',
    );
    expect(sql).toContain('v_old.imported_cleaner_value');
    expect(sql).toContain('when v_crew is not null then v_replacement_assignees');
    expect(sql).toContain('v_replacement_assignees uuid[]');
    expect(sql).toContain('when v_crew is not null then now()');
    expect(sql).toContain('when v_crew is not null then null');
    expect(sql).toContain('security definer');
    expect(sql).toContain('set search_path = public');
    expect(sql).toContain(
      'grant execute on function public.split_recurring_series(uuid, uuid, jsonb) to service_role',
    );
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).not.toContain('tenant_imported_employees_email_uidx');
    expect(sql).not.toMatch(/create unique index/i);
  });
});
