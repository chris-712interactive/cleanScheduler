import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const invokerFunctions = [
  'apply_tenant_invoice_payment()',
  'enforce_customer_subscriptions_tenant_match()',
  'enforce_instant_booking_offer_tenant()',
  'enforce_instant_booking_zone_coverage_tenant()',
  'enforce_recurring_rule_customer_tenant()',
  'enforce_recurring_rule_property()',
  'enforce_scheduled_visit_property()',
  'enforce_tenant_invoice_payment_tenant()',
  'enforce_tenant_quote_property()',
  'enforce_visit_assignee_membership()',
  'seed_tenant_system_roles_for_tenant()',
  'set_updated_at()',
  'sync_public_booking_request_enabled()',
  'sync_tenant_membership_role_from_role_id()',
  'sync_tenant_membership_role_id_from_role()',
  'tenant_pay_periods_delete_guard()',
  'tenant_pay_periods_guard()',
  'tenant_quote_acceptance_snapshots_fill_tenant()',
  'tenant_quote_e_signatures_fill_tenant()',
  'tenant_quote_line_items_fill_tenant()',
  'tenant_quotes_enforce_supersede_scope()',
  'tenant_quotes_reject_mutations_when_expired()',
  'tenant_quotes_reject_superseded_response()',
  'tenant_quotes_require_e_signature_before_accept()',
  'tenant_quotes_reset_property_on_customer_change()',
  'tenant_quotes_set_acceptance_lock()',
  'tenant_quotes_set_default_quote_group()',
  'tenant_visit_ratings_touch()',
  'tenants_seed_operational_settings()',
  'current_app_role()',
  'current_tenant_id()',
  'is_platform_admin()',
  'is_platform_staff()',
  'is_tenant_owner_or_admin(uuid)',
  'instant_booking_state_abbr(text)',
] as const;

const definerTriggerFunctions = [
  'rls_auto_enable()',
  'sync_tenant_stripe_connect_status()',
  'tenant_quote_acceptance_snapshot_fn()',
  'tenants_seed_referral_program()',
  'enforce_campaign_audience_segment_scope()',
  'enforce_campaign_audience_segment_tenant()',
  'enforce_hiring_shadow_scope()',
  'enforce_invoice_card_attempt_scope()',
  'enforce_recurring_rule_saved_crew()',
  'enforce_saved_crew_member_scope()',
  'enforce_saved_crew_tenant()',
  'enforce_saved_payment_method_scope()',
  'enforce_support_push_subscription_scope()',
  'quickbooks_enqueue_customer()',
  'quickbooks_enqueue_identity()',
  'quickbooks_enqueue_invoice()',
  'quickbooks_enqueue_payment()',
  'quickbooks_enqueue_profile()',
  'release_route_location_bases()',
] as const;

describe('0180 Supabase security advisor cleanup', () => {
  const sql = readFileSync(
    join(process.cwd(), 'supabase/migrations/0180_supabase_security_advisor_cleanup.sql'),
    'utf8',
  );

  it('pins search_path on the 39 invoker functions', () => {
    for (const signature of invokerFunctions) {
      expect(sql).toContain(`alter function public.${signature} set search_path = public;`);
    }
    expect(sql).toContain(
      'alter function public.platform_support_ticket_is_open(public.platform_support_ticket_status)',
    );
    expect(sql).toContain('alter function public.instant_booking_travel_minutes(');
    expect(sql).toContain('alter function public.instant_booking_ranges_conflict(');
    expect(sql).toContain('alter function public.instant_booking_assignee_conflict(');
    expect(sql.match(/set search_path = public;/g)?.length).toBe(39);
  });

  it('revokes API execute on the definer trigger functions', () => {
    for (const signature of definerTriggerFunctions) {
      if (signature === 'rls_auto_enable()') {
        expect(sql).toContain("p.proname = 'rls_auto_enable'");
        expect(sql).toContain('revoke execute on function %s from public, anon, authenticated');
        continue;
      }
      expect(sql).toContain(
        `revoke execute on function public.${signature}\n  from public, anon, authenticated;`,
      );
    }
  });

  it('keeps authenticated execute on the customer-identity helpers', () => {
    expect(sql).toContain(
      'revoke execute on function public.auth_owns_customer(uuid) from public, anon;',
    );
    expect(sql).toContain(
      'revoke execute on function public.auth_owns_customer_identity(uuid) from public, anon;',
    );
    expect(sql).toContain(
      'revoke execute on function public.tenant_member_can_read_customer_identity(uuid)\n  from public, anon;',
    );
    expect(sql).toContain(
      'grant execute on function public.auth_owns_customer(uuid) to authenticated;',
    );
    expect(sql).toContain(
      'grant execute on function public.auth_owns_customer_identity(uuid) to authenticated;',
    );
    expect(sql).not.toMatch(
      /revoke execute on function public\.auth_owns_customer\(uuid\) from public, anon, authenticated/,
    );
  });

  it('moves btree_gist into extensions only when it is still in public', () => {
    expect(sql).toContain('create schema if not exists extensions;');
    expect(sql).toContain(
      'grant usage on schema extensions to public, anon, authenticated, service_role;',
    );
    expect(sql).toContain("if current_schema = 'public' then");
    expect(sql).toContain('alter extension btree_gist set schema extensions;');
  });
});
