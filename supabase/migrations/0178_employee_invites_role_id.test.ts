import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('0178 owner role RLS', () => {
  const sql = readFileSync(
    join(process.cwd(), 'supabase/migrations/0178_employee_invites_role_id.sql'),
    'utf8',
  );

  it('blocks writes to the built-in Owner role and its permission rows', () => {
    expect(sql).toContain("slug <> 'owner'");
    expect(sql).toContain("base_role <> 'owner'::public.tenant_role");
    expect(sql).toContain("tr.slug <> 'owner'");
    expect(sql).toContain("tr.base_role <> 'owner'::public.tenant_role");
    expect(sql).toContain('has_live_support_session');
  });
});
