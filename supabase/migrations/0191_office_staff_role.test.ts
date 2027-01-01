import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0191_office_staff_role.sql'),
  'utf8',
);

describe('0191_office_staff_role.sql', () => {
  it('seeds office staff and invoices.manage without applying from an agent', () => {
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).toContain("'office-staff'");
    expect(sql).toContain("'invoices.manage'");
    expect(sql).toContain("'viewer'::public.tenant_role");
    expect(sql).toContain('seed_tenant_system_roles_for_tenant');
    expect(sql).toContain('set search_path = public');
    expect(sql).not.toContain('user_metadata');
  });
});
