import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0186_quote_invoice_settings_write_rls.sql'),
  'utf8',
);

describe('0186_quote_invoice_settings_write_rls.sql', () => {
  it('limits quote, invoice, zone, and settings writes to owners, admins, and live support', () => {
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).toContain('drop policy if exists "tenant_quotes_admin_or_tenant_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_quote_line_items_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_invoices_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_invoice_payments_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_operational_settings_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_service_zones_member_all"');
    expect(sql).toContain(
      'drop policy if exists "tenant_instant_booking_zone_coverage_member_all"',
    );
    expect(sql).toContain('tenant_quotes_office_write');
    expect(sql).toContain('tenant_quote_line_items_office_write');
    expect(sql).toContain('tenant_invoices_office_write');
    expect(sql).toContain('tenant_invoice_payments_office_write');
    expect(sql).toContain('tenant_operational_settings_office_write');
    expect(sql).toContain('tenant_service_zones_member_read');
    expect(sql).toContain('tenant_service_zones_office_write');
    expect(sql).toContain('tenant_instant_booking_zone_coverage_member_read');
    expect(sql).toContain('tenant_instant_booking_zone_coverage_office_write');
    expect(sql).toContain('is_tenant_office_member(tenant_id)');
    expect(sql).toContain('has_live_support_session(tenant_id)');
    expect(sql).toContain('has_tenant_membership(tenant_id)');
    expect(sql).not.toContain('user_metadata');
    expect(sql).not.toContain('drop policy if exists "tenant_invoices_customer_read"');
    expect(sql).not.toContain('drop policy if exists "tenant_invoice_payments_customer_read"');
    expect(sql).not.toContain('drop policy if exists "tenant_quotes_admin_or_tenant_member_read"');
    expect(sql).not.toContain('drop policy if exists "tenant_invoices_member_read"');
  });
});
