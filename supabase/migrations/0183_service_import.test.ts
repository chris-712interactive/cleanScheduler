import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0183_service_import.sql'),
  'utf8',
);

describe('0183_service_import.sql', () => {
  it('adds import markers, descriptions, and a service-role import function', () => {
    expect(sql).toContain('imported_service_id text');
    expect(sql).toContain('imported_service_source text');
    expect(sql).toContain('imported_at timestamptz');
    expect(sql).toContain('description text');
    expect(sql).toContain('tenant_service_templates_imported_uidx');
    expect(sql).toContain('tenant_instant_booking_offers_imported_uidx');
    expect(sql).toContain('create or replace function public.import_tenant_services');
    expect(sql).toContain('security definer');
    expect(sql).toContain('set search_path = public');
    expect(sql).toContain('pg_advisory_xact_lock');
    expect(sql).toContain(
      'grant execute on function public.import_tenant_services(uuid, text, boolean, jsonb)',
    );
    expect(sql).toContain('to service_role');
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).not.toContain('drop policy');
  });
});
