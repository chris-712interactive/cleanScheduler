import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/0189_quote_booking_write_rls.sql'),
  'utf8',
);

const pipelineActions = readFileSync(
  join(process.cwd(), 'app/tenant/settings/quotes-pipeline/actions.ts'),
  'utf8',
);
const pipelineLoader = readFileSync(
  join(process.cwd(), 'lib/tenant/quotePipelineStages.ts'),
  'utf8',
);
const customerQuoteActions = readFileSync(
  join(process.cwd(), 'app/customer/quotes/actions.ts'),
  'utf8',
);
const customerQuotePage = readFileSync(
  join(process.cwd(), 'app/customer/quotes/[id]/page.tsx'),
  'utf8',
);
const tenantQuotePage = readFileSync(
  join(process.cwd(), 'app/tenant/quotes/[id]/page.tsx'),
  'utf8',
);
const instantActions = readFileSync(join(process.cwd(), 'app/book/instantActions.ts'), 'utf8');
const bookPage = readFileSync(join(process.cwd(), 'app/book/page.tsx'), 'utf8');
const reviewActions = readFileSync(
  join(process.cwd(), 'app/tenant/settings/booking-requests/reviewActions.ts'),
  'utf8',
);
const arrivalSizeActions = readFileSync(
  join(process.cwd(), 'app/tenant/schedule/arrivalSizeActions.ts'),
  'utf8',
);

describe('0189_quote_booking_write_rls.sql', () => {
  it('limits quote and booking writes to owners, admins, and live support', () => {
    expect(sql).toContain('Do not apply it from an agent');
    expect(sql).toContain('Agents must not apply it');
    expect(sql).toContain('drop policy if exists "tenant_quote_pipeline_stages_member_all"');
    expect(sql).toContain('drop policy if exists "tenant_quote_acceptance_snapshots_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_quote_e_signatures_member_write"');
    expect(sql).toContain('drop policy if exists "tenant_instant_bookings_member_all"');
    expect(sql).toContain('drop policy if exists "tenant_instant_slot_tokens_member_all"');
    expect(sql).toContain('tenant_quote_pipeline_stages_member_read');
    expect(sql).toContain('tenant_quote_pipeline_stages_office_write');
    expect(sql).toContain('tenant_quote_acceptance_snapshots_office_write');
    expect(sql).toContain('tenant_quote_e_signatures_office_write');
    expect(sql).toContain('tenant_instant_bookings_member_read');
    expect(sql).toContain('tenant_instant_bookings_office_write');
    expect(sql).toContain('tenant_instant_slot_tokens_member_read');
    expect(sql).toContain('tenant_instant_slot_tokens_office_write');
    expect(sql).toContain('is_tenant_office_member(tenant_id)');
    expect(sql).toContain('has_live_support_session(tenant_id)');
    expect(sql).toContain('has_tenant_membership(tenant_id)');
    expect(sql).not.toContain('user_metadata');
    expect(sql).not.toContain(
      'drop policy if exists "tenant_quote_acceptance_snapshots_member_read"',
    );
    expect(sql).not.toContain('drop policy if exists "tenant_quote_e_signatures_member_read"');
  });

  it('allows owner and admin writes and denies cleaner, viewer, and other-tenant writes', () => {
    const liveSql = sql.slice(
      sql.indexOf(
        'drop policy if exists "tenant_quote_pipeline_stages_member_all"\n  on public.tenant_quote_pipeline_stages;',
      ),
    );
    expect(liveSql).toContain('create policy "tenant_quote_pipeline_stages_office_write"');
    expect(liveSql).toContain('create policy "tenant_quote_acceptance_snapshots_office_write"');
    expect(liveSql).toContain('create policy "tenant_quote_e_signatures_office_write"');
    expect(liveSql).toContain('create policy "tenant_instant_bookings_office_write"');
    expect(liveSql).toContain('create policy "tenant_instant_slot_tokens_office_write"');
    expect(liveSql).toContain('is_tenant_office_member(tenant_id)');
    expect(liveSql).not.toContain('create policy "tenant_quote_pipeline_stages_member_all"');
    expect(liveSql).not.toContain('create policy "tenant_quote_acceptance_snapshots_member_write"');
    expect(liveSql).not.toContain('create policy "tenant_quote_e_signatures_member_write"');
    expect(liveSql).not.toContain('create policy "tenant_instant_bookings_member_all"');
    expect(liveSql).not.toContain('create policy "tenant_instant_slot_tokens_member_all"');
    const officeWrite = liveSql.slice(
      liveSql.indexOf('create policy "tenant_quote_pipeline_stages_office_write"'),
      liveSql.indexOf('drop policy if exists "tenant_quote_acceptance_snapshots_member_write"'),
    );
    expect(officeWrite).toContain('is_tenant_office_member(tenant_id)');
    expect(officeWrite).not.toContain('has_tenant_membership(tenant_id)');
  });

  it('keeps customer-portal and public booking writes on the service role', () => {
    expect(pipelineActions).toContain('createAdminClient()');
    expect(pipelineActions).toContain("from('tenant_quote_pipeline_stages')");
    expect(pipelineActions).not.toContain('createClient()');
    expect(pipelineLoader).toContain(".from('tenant_quote_pipeline_stages')");
    expect(pipelineLoader).toContain('.insert(');

    expect(customerQuoteActions).toContain('createAdminClient()');
    expect(customerQuoteActions).toContain("from('tenant_quote_acceptance_e_signatures')");
    expect(customerQuoteActions).toContain('.insert(');
    expect(customerQuotePage).toContain('createAdminClient()');
    expect(customerQuotePage).toContain("from('tenant_quote_acceptance_snapshots')");
    expect(customerQuotePage).toContain("from('tenant_quote_acceptance_e_signatures')");
    expect(tenantQuotePage).toContain('createTenantPortalDbClient()');
    expect(tenantQuotePage).toContain("from('tenant_quote_acceptance_snapshots')");
    expect(tenantQuotePage).toContain("from('tenant_quote_acceptance_e_signatures')");

    expect(instantActions).toContain('gated.admin');
    expect(instantActions).toContain("from('tenant_instant_slot_tokens')");
    expect(instantActions).toContain("from('tenant_instant_bookings')");
    expect(bookPage).toContain('createAdminClient()');
    expect(bookPage).toContain("from('tenant_instant_bookings')");
    expect(reviewActions).toContain('createAdminClient()');
    expect(reviewActions).toContain("from('tenant_instant_bookings')");
    expect(arrivalSizeActions).toContain('createAdminClient()');
  });
});
