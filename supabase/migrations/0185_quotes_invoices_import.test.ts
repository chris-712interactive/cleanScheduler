import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0185_quotes_invoices_import.sql'),
  'utf8',
);

describe('0185_quotes_invoices_import.sql', () => {
  it('adds import markers, excludes QuickBooks, and keeps the import function service-role only', () => {
    expect(sql).toContain('imported_quote_id text');
    expect(sql).toContain('imported_invoice_id text');
    expect(sql).toContain('is_imported_payment boolean not null default false');
    expect(sql).toContain('imported_reminders_enabled boolean not null default false');
    expect(sql).toContain('tenant_quotes_imported_uidx');
    expect(sql).toContain('tenant_invoices_imported_uidx');
    expect(sql).toContain('supersedes_quote_id is null');
    expect(sql).toContain('create or replace function public.import_tenant_quotes_invoices');
    expect(sql).toContain('if new.imported_invoice_id is not null then');
    expect(sql).toContain('if new.is_imported_payment then');
    expect(sql).toContain('and i.imported_invoice_id is null');
    expect(sql).toContain(
      'grant execute on function public.import_tenant_quotes_invoices(uuid, text, text, uuid, jsonb)',
    );
    expect(sql).toContain('to service_role');
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).not.toContain('drop policy');
  });
});
