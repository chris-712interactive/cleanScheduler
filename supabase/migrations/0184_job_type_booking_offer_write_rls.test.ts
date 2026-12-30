import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0184_job_type_booking_offer_write_rls.sql'),
  'utf8',
);

describe('0184_job_type_booking_offer_write_rls.sql', () => {
  it('limits job type and booking offer writes to owners, admins, and live support', () => {
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).toContain('drop policy if exists "tenant_service_templates_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_instant_booking_offers_member_all"');
    expect(sql).toContain('tenant_service_templates_office_write');
    expect(sql).toContain('tenant_instant_booking_offers_member_read');
    expect(sql).toContain('tenant_instant_booking_offers_office_write');
    expect(sql).toContain('is_tenant_office_member(tenant_id)');
    expect(sql).toContain('has_live_support_session(tenant_id)');
    expect(sql).toContain('has_tenant_membership(tenant_id)');
    expect(sql).not.toContain('user_metadata');
  });
});
