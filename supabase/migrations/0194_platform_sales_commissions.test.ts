import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0194_platform_sales_commissions.sql'),
  'utf8',
);

describe('0194 platform sales commissions', () => {
  it('creates commission tables with forced RLS and staff ownership reads', () => {
    expect(sql).toContain('create table if not exists public.platform_commission_attributions');
    expect(sql).toContain('create table if not exists public.platform_commission_payments');
    expect(sql).toContain('create table if not exists public.platform_commission_ledger');
    expect(sql).toContain('create table if not exists public.platform_commission_statements');
    expect(sql).toContain('force row level security');
    expect(sql).toContain('is_platform_staff()');
    expect(sql).toContain('is_platform_admin()');
    expect(sql).toContain('rep_user_id = auth.uid()');
    expect(sql).toContain(
      'grant select on table public.platform_commission_ledger to authenticated',
    );
    expect(sql).not.toMatch(
      /grant select, insert, update, delete on table public\.platform_commission_ledger to authenticated/,
    );
    expect(sql).toContain('lock_platform_commission_attribution');
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).not.toContain('user_metadata');
  });
});
