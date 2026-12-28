-- =============================================================================
-- 0180_supabase_security_advisor_cleanup.sql
-- =============================================================================
-- Close the audited Supabase security advisor warnings that are safe to fix
-- in SQL:
--   * pin search_path on 39 SECURITY INVOKER functions
--   * revoke EXECUTE from PUBLIC, anon, and authenticated on 19 SECURITY
--     DEFINER trigger / event-trigger functions
--   * revoke EXECUTE from PUBLIC and anon on the three customer-identity
--     RLS helpers, keeping authenticated EXECUTE
--   * move btree_gist out of public into extensions
--
-- Trigger functions keep EXECUTE for the table owner and service_role so
-- DML still fires them. Live RLS helpers used by policies are not revoked
-- from authenticated. Deny-all service-role tables, leaked-password
-- protection, and remote databases are out of scope.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   alter function public.current_app_role() reset search_path;
--   -- repeat RESET for the other 38 pinned functions
--   grant execute on function public.sync_tenant_stripe_connect_status()
--     to public, anon, authenticated;
--   -- repeat GRANT for the other definer trigger functions that previously
--   -- inherited PUBLIC or had authenticated EXECUTE
--   grant execute on function public.auth_owns_customer(uuid) to public, anon;
--   grant execute on function public.auth_owns_customer_identity(uuid)
--     to public, anon;
--   grant execute on function public.tenant_member_can_read_customer_identity(uuid)
--     to public, anon;
--   alter extension btree_gist set schema public;

-- -----------------------------------------------------------------------------
-- 1. Pin search_path on SECURITY INVOKER functions
-- -----------------------------------------------------------------------------
-- None of these bodies call objects that live only in extensions. public is
-- enough: auth.* stays schema-qualified, and pg_catalog remains visible.

alter function public.apply_tenant_invoice_payment() set search_path = public;
alter function public.enforce_customer_subscriptions_tenant_match() set search_path = public;
alter function public.enforce_instant_booking_offer_tenant() set search_path = public;
alter function public.enforce_instant_booking_zone_coverage_tenant() set search_path = public;
alter function public.enforce_recurring_rule_customer_tenant() set search_path = public;
alter function public.enforce_recurring_rule_property() set search_path = public;
alter function public.enforce_scheduled_visit_property() set search_path = public;
alter function public.enforce_tenant_invoice_payment_tenant() set search_path = public;
alter function public.enforce_tenant_quote_property() set search_path = public;
alter function public.enforce_visit_assignee_membership() set search_path = public;
alter function public.seed_tenant_system_roles_for_tenant() set search_path = public;
alter function public.set_updated_at() set search_path = public;
alter function public.sync_public_booking_request_enabled() set search_path = public;
alter function public.sync_tenant_membership_role_from_role_id() set search_path = public;
alter function public.sync_tenant_membership_role_id_from_role() set search_path = public;
alter function public.tenant_pay_periods_delete_guard() set search_path = public;
alter function public.tenant_pay_periods_guard() set search_path = public;
alter function public.tenant_quote_acceptance_snapshots_fill_tenant() set search_path = public;
alter function public.tenant_quote_e_signatures_fill_tenant() set search_path = public;
alter function public.tenant_quote_line_items_fill_tenant() set search_path = public;
alter function public.tenant_quotes_enforce_supersede_scope() set search_path = public;
alter function public.tenant_quotes_reject_mutations_when_expired() set search_path = public;
alter function public.tenant_quotes_reject_superseded_response() set search_path = public;
alter function public.tenant_quotes_require_e_signature_before_accept() set search_path = public;
alter function public.tenant_quotes_reset_property_on_customer_change() set search_path = public;
alter function public.tenant_quotes_set_acceptance_lock() set search_path = public;
alter function public.tenant_quotes_set_default_quote_group() set search_path = public;
alter function public.tenant_visit_ratings_touch() set search_path = public;
alter function public.tenants_seed_operational_settings() set search_path = public;

alter function public.current_app_role() set search_path = public;
alter function public.current_tenant_id() set search_path = public;
alter function public.is_platform_admin() set search_path = public;
alter function public.is_platform_staff() set search_path = public;
alter function public.is_tenant_owner_or_admin(uuid) set search_path = public;
alter function public.platform_support_ticket_is_open(public.platform_support_ticket_status)
  set search_path = public;
alter function public.instant_booking_state_abbr(text) set search_path = public;
alter function public.instant_booking_travel_minutes(
  double precision, double precision, text, text, text,
  double precision, double precision, text, text, text, integer
) set search_path = public;
alter function public.instant_booking_ranges_conflict(
  timestamptz, timestamptz, timestamptz, timestamptz, integer
) set search_path = public;
alter function public.instant_booking_assignee_conflict(
  uuid, uuid, timestamptz, timestamptz, integer, integer,
  double precision, double precision, text, text, text, uuid
) set search_path = public;

-- -----------------------------------------------------------------------------
-- 2. SECURITY DEFINER trigger / event-trigger functions are not a public API
-- -----------------------------------------------------------------------------
-- Trigger execution does not require the DML role to hold EXECUTE. Keep
-- service_role so a service-role write still has an explicit grant.

revoke execute on function public.sync_tenant_stripe_connect_status()
  from public, anon, authenticated;
revoke execute on function public.tenant_quote_acceptance_snapshot_fn()
  from public, anon, authenticated;
revoke execute on function public.tenants_seed_referral_program()
  from public, anon, authenticated;
revoke execute on function public.enforce_campaign_audience_segment_scope()
  from public, anon, authenticated;
revoke execute on function public.enforce_campaign_audience_segment_tenant()
  from public, anon, authenticated;
revoke execute on function public.enforce_hiring_shadow_scope()
  from public, anon, authenticated;
revoke execute on function public.enforce_invoice_card_attempt_scope()
  from public, anon, authenticated;
revoke execute on function public.enforce_recurring_rule_saved_crew()
  from public, anon, authenticated;
revoke execute on function public.enforce_saved_crew_member_scope()
  from public, anon, authenticated;
revoke execute on function public.enforce_saved_crew_tenant()
  from public, anon, authenticated;
revoke execute on function public.enforce_saved_payment_method_scope()
  from public, anon, authenticated;
revoke execute on function public.enforce_support_push_subscription_scope()
  from public, anon, authenticated;
revoke execute on function public.quickbooks_enqueue_customer()
  from public, anon, authenticated;
revoke execute on function public.quickbooks_enqueue_identity()
  from public, anon, authenticated;
revoke execute on function public.quickbooks_enqueue_invoice()
  from public, anon, authenticated;
revoke execute on function public.quickbooks_enqueue_payment()
  from public, anon, authenticated;
revoke execute on function public.quickbooks_enqueue_profile()
  from public, anon, authenticated;
revoke execute on function public.release_route_location_bases()
  from public, anon, authenticated;

grant execute on function public.sync_tenant_stripe_connect_status() to service_role;
grant execute on function public.tenant_quote_acceptance_snapshot_fn() to service_role;
grant execute on function public.tenants_seed_referral_program() to service_role;
grant execute on function public.enforce_campaign_audience_segment_scope() to service_role;
grant execute on function public.enforce_campaign_audience_segment_tenant() to service_role;
grant execute on function public.enforce_hiring_shadow_scope() to service_role;
grant execute on function public.enforce_invoice_card_attempt_scope() to service_role;
grant execute on function public.enforce_recurring_rule_saved_crew() to service_role;
grant execute on function public.enforce_saved_crew_member_scope() to service_role;
grant execute on function public.enforce_saved_crew_tenant() to service_role;
grant execute on function public.enforce_saved_payment_method_scope() to service_role;
grant execute on function public.enforce_support_push_subscription_scope() to service_role;
grant execute on function public.quickbooks_enqueue_customer() to service_role;
grant execute on function public.quickbooks_enqueue_identity() to service_role;
grant execute on function public.quickbooks_enqueue_invoice() to service_role;
grant execute on function public.quickbooks_enqueue_payment() to service_role;
grant execute on function public.quickbooks_enqueue_profile() to service_role;
grant execute on function public.release_route_location_bases() to service_role;

-- Hosted projects may have the dashboard event-trigger helper. Local stacks
-- and a re-run stay safe when the function is absent.
do $$
declare
  fn regprocedure;
begin
  select p.oid::regprocedure
    into fn
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'rls_auto_enable'
    and pg_get_function_identity_arguments(p.oid) = '';

  if fn is not null then
    execute format(
      'revoke execute on function %s from public, anon, authenticated',
      fn
    );
    execute format('grant execute on function %s to service_role', fn);
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Customer-identity RLS helpers stay callable by signed-in users
-- -----------------------------------------------------------------------------

revoke execute on function public.auth_owns_customer(uuid) from public, anon;
revoke execute on function public.auth_owns_customer_identity(uuid) from public, anon;
revoke execute on function public.tenant_member_can_read_customer_identity(uuid)
  from public, anon;

grant execute on function public.auth_owns_customer(uuid) to authenticated;
grant execute on function public.auth_owns_customer_identity(uuid) to authenticated;
grant execute on function public.tenant_member_can_read_customer_identity(uuid)
  to authenticated;
grant execute on function public.auth_owns_customer(uuid) to service_role;
grant execute on function public.auth_owns_customer_identity(uuid) to service_role;
grant execute on function public.tenant_member_can_read_customer_identity(uuid)
  to service_role;

-- -----------------------------------------------------------------------------
-- 4. Move btree_gist out of public
-- -----------------------------------------------------------------------------
-- Exclusion constraint tenant_booking_slot_locks_no_overlap stores operator
-- class OIDs, so existing locks keep working after the schema move.

create schema if not exists extensions;

grant usage on schema extensions to public, anon, authenticated, service_role;

do $$
declare
  current_schema text;
begin
  select n.nspname
    into current_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'btree_gist';

  if current_schema = 'public' then
    alter extension btree_gist set schema extensions;
  end if;
end
$$;
