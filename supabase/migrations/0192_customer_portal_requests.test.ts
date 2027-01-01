import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0192_customer_portal_requests.sql'),
  'utf8',
);

describe('0192 customer portal requests', () => {
  it('creates the request table with forced RLS and no authenticated updates', () => {
    expect(sql).toContain('create table if not exists public.customer_portal_requests');
    expect(sql).toContain('drop policy if exists customer_portal_requests_customer_read');
    expect(sql).toContain('drop trigger if exists customer_portal_requests_guard');
    expect(sql).toContain('force row level security');
    expect(sql).toContain(
      'grant select, insert on table public.customer_portal_requests to authenticated',
    );
    expect(sql).not.toMatch(
      /grant select, insert, update, delete on table public\.customer_portal_requests to authenticated/,
    );
    expect(sql).toContain('customer_portal_requests_customer_read');
    expect(sql).toContain('customer_portal_requests_customer_insert');
    expect(sql).toContain('customer_portal_requests_member_read');
    expect(sql).toContain('auth_owns_customer(customer_id)');
    expect(sql).toContain('has_tenant_membership(tenant_id)');
    expect(sql).toContain("kind in ('cleaning', 'profile_change', 'property_change', 'cancel')");
  });
});
