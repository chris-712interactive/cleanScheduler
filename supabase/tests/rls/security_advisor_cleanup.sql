-- Security advisor cleanup. Invoker functions have a pinned search_path.
-- Definer trigger functions are not executable by PUBLIC, anon, or
-- authenticated, and tenant inserts still fire those triggers. Customer
-- identity helpers stay executable by authenticated. btree_gist lives in
-- extensions, and overlapping booking slot locks are still rejected.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/security_advisor_cleanup.sql

\set ON_ERROR_STOP on

BEGIN;

CREATE FUNCTION pg_temp.function_oid(p_name text, p_args text)
RETURNS oid
LANGUAGE sql
AS $$
  SELECT p.oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = p_name
    AND pg_get_function_identity_arguments(p.oid) = p_args;
$$;

CREATE FUNCTION pg_temp.public_can_execute(p_oid oid)
RETURNS boolean
LANGUAGE sql
AS $$
  SELECT CASE
    WHEN p.proacl IS NULL THEN true
    ELSE EXISTS (
      SELECT 1
      FROM aclexplode(p.proacl) a
      WHERE a.grantee = 0
        AND a.privilege_type = 'EXECUTE'
    )
  END
  FROM pg_proc p
  WHERE p.oid = p_oid;
$$;

DO $$
DECLARE
  rec record;
  missing text;
  fn oid;
  workspace_id uuid;
  identity_id uuid;
  customer_id uuid;
  booking_a uuid;
  booking_b uuid;
  booking_c uuid;
  assignee uuid := gen_random_uuid();
  slug text := 'adv' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  overlap_rejected boolean := false;
  ext_schema text;
  seeded_settings integer;
  seeded_referral integer;
  touched_at timestamptz;
BEGIN
  FOR rec IN
    SELECT *
    FROM (
      VALUES
        ('apply_tenant_invoice_payment', ''),
        ('enforce_customer_subscriptions_tenant_match', ''),
        ('enforce_instant_booking_offer_tenant', ''),
        ('enforce_instant_booking_zone_coverage_tenant', ''),
        ('enforce_recurring_rule_customer_tenant', ''),
        ('enforce_recurring_rule_property', ''),
        ('enforce_scheduled_visit_property', ''),
        ('enforce_tenant_invoice_payment_tenant', ''),
        ('enforce_tenant_quote_property', ''),
        ('enforce_visit_assignee_membership', ''),
        ('seed_tenant_system_roles_for_tenant', ''),
        ('set_updated_at', ''),
        ('sync_public_booking_request_enabled', ''),
        ('sync_tenant_membership_role_from_role_id', ''),
        ('sync_tenant_membership_role_id_from_role', ''),
        ('tenant_pay_periods_delete_guard', ''),
        ('tenant_pay_periods_guard', ''),
        ('tenant_quote_acceptance_snapshots_fill_tenant', ''),
        ('tenant_quote_e_signatures_fill_tenant', ''),
        ('tenant_quote_line_items_fill_tenant', ''),
        ('tenant_quotes_enforce_supersede_scope', ''),
        ('tenant_quotes_reject_mutations_when_expired', ''),
        ('tenant_quotes_reject_superseded_response', ''),
        ('tenant_quotes_require_e_signature_before_accept', ''),
        ('tenant_quotes_reset_property_on_customer_change', ''),
        ('tenant_quotes_set_acceptance_lock', ''),
        ('tenant_quotes_set_default_quote_group', ''),
        ('tenant_visit_ratings_touch', ''),
        ('tenants_seed_operational_settings', ''),
        ('current_app_role', ''),
        ('current_tenant_id', ''),
        ('is_platform_admin', ''),
        ('is_platform_staff', ''),
        ('is_tenant_owner_or_admin', 'p_tenant_id uuid'),
        ('platform_support_ticket_is_open', 'p_status platform_support_ticket_status'),
        ('instant_booking_state_abbr', 'raw text'),
        ('instant_booking_travel_minutes', 'a_lat double precision, a_lng double precision, a_city text, a_state text, a_postal text, b_lat double precision, b_lng double precision, b_city text, b_state text, b_postal text, mph integer'),
        ('instant_booking_ranges_conflict', 'a_start timestamp with time zone, a_end timestamp with time zone, b_start timestamp with time zone, b_end timestamp with time zone, pad_minutes integer'),
        ('instant_booking_assignee_conflict', 'p_tenant_id uuid, p_assignee uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_buffer integer, p_travel_mph integer, p_lat double precision, p_lng double precision, p_city text, p_state text, p_postal text, p_ignore_booking uuid')
    ) AS t(name, args)
  LOOP
    fn := pg_temp.function_oid(rec.name, rec.args);
    IF fn IS NULL THEN
      RAISE EXCEPTION 'missing invoker function %(%)', rec.name, rec.args;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = fn
        AND (
          p.prosecdef
          OR p.proconfig IS NULL
          OR NOT (p.proconfig @> ARRAY['search_path=public'])
        )
    ) THEN
      RAISE EXCEPTION '% must be security invoker with search_path=public', rec.name;
    END IF;
  END LOOP;

  FOR rec IN
    SELECT *
    FROM (
      VALUES
        ('sync_tenant_stripe_connect_status', ''),
        ('tenant_quote_acceptance_snapshot_fn', ''),
        ('tenants_seed_referral_program', ''),
        ('enforce_campaign_audience_segment_scope', ''),
        ('enforce_campaign_audience_segment_tenant', ''),
        ('enforce_hiring_shadow_scope', ''),
        ('enforce_invoice_card_attempt_scope', ''),
        ('enforce_recurring_rule_saved_crew', ''),
        ('enforce_saved_crew_member_scope', ''),
        ('enforce_saved_crew_tenant', ''),
        ('enforce_saved_payment_method_scope', ''),
        ('enforce_support_push_subscription_scope', ''),
        ('quickbooks_enqueue_customer', ''),
        ('quickbooks_enqueue_identity', ''),
        ('quickbooks_enqueue_invoice', ''),
        ('quickbooks_enqueue_payment', ''),
        ('quickbooks_enqueue_profile', ''),
        ('release_route_location_bases', '')
    ) AS t(name, args)
  LOOP
    fn := pg_temp.function_oid(rec.name, rec.args);
    IF fn IS NULL THEN
      RAISE EXCEPTION 'missing definer trigger function %', rec.name;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = fn AND p.prosecdef) THEN
      RAISE EXCEPTION '% must stay security definer', rec.name;
    END IF;
    IF pg_temp.public_can_execute(fn)
       OR has_function_privilege('anon', fn, 'execute')
       OR has_function_privilege('authenticated', fn, 'execute') THEN
      RAISE EXCEPTION '% must not be executable by PUBLIC, anon, or authenticated', rec.name;
    END IF;
  END LOOP;

  fn := pg_temp.function_oid('rls_auto_enable', '');
  IF fn IS NOT NULL THEN
    IF pg_temp.public_can_execute(fn)
       OR has_function_privilege('anon', fn, 'execute')
       OR has_function_privilege('authenticated', fn, 'execute') THEN
      RAISE EXCEPTION 'rls_auto_enable must not be executable by PUBLIC, anon, or authenticated';
    END IF;
  END IF;

  FOR rec IN
    SELECT *
    FROM (
      VALUES
        ('auth_owns_customer', 'p_customer_id uuid'),
        ('auth_owns_customer_identity', 'p_customer_identity_id uuid'),
        ('tenant_member_can_read_customer_identity', 'p_customer_identity_id uuid')
    ) AS t(name, args)
  LOOP
    fn := pg_temp.function_oid(rec.name, rec.args);
    IF fn IS NULL THEN
      RAISE EXCEPTION 'missing customer identity helper %', rec.name;
    END IF;
    IF pg_temp.public_can_execute(fn)
       OR has_function_privilege('anon', fn, 'execute') THEN
      RAISE EXCEPTION '% must not be executable by PUBLIC or anon', rec.name;
    END IF;
    IF NOT has_function_privilege('authenticated', fn, 'execute') THEN
      RAISE EXCEPTION '% must stay executable by authenticated', rec.name;
    END IF;
  END LOOP;

  SELECT n.nspname
    INTO ext_schema
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'btree_gist';
  IF ext_schema IS DISTINCT FROM 'extensions' THEN
    RAISE EXCEPTION 'btree_gist must live in extensions, found %', ext_schema;
  END IF;

  INSERT INTO public.tenants (slug, name)
  VALUES (slug, 'Advisor cleanup')
  RETURNING id INTO workspace_id;

  SELECT count(*) INTO seeded_settings
  FROM public.tenant_operational_settings s
  WHERE s.tenant_id = workspace_id;
  SELECT count(*) INTO seeded_referral
  FROM public.tenant_referral_programs r
  WHERE r.tenant_id = workspace_id;
  IF seeded_settings <> 1 OR seeded_referral <> 1 THEN
    RAISE EXCEPTION 'tenant insert triggers did not seed settings and referral rows';
  END IF;

  UPDATE public.tenants
  SET name = 'Advisor cleanup updated'
  WHERE id = workspace_id
  RETURNING updated_at INTO touched_at;
  IF touched_at IS NULL THEN
    RAISE EXCEPTION 'set_updated_at trigger did not run';
  END IF;

  INSERT INTO public.customer_identities (email, full_name)
  VALUES (slug || '@example.test', 'Advisor Customer')
  RETURNING id INTO identity_id;
  INSERT INTO public.customers (tenant_id, customer_identity_id)
  VALUES (workspace_id, identity_id)
  RETURNING id INTO customer_id;

  INSERT INTO public.tenant_instant_bookings (
    tenant_id, public_token, customer_id, assignee_user_id,
    starts_at, ends_at, duration_minutes, price_cents,
    customer_email, customer_name, title
  ) VALUES (
    workspace_id, slug || '-a', customer_id, assignee,
    timestamptz '2026-04-01 10:00:00+00', timestamptz '2026-04-01 12:00:00+00',
    120, 1000, slug || '@example.test', 'Advisor Customer', 'Hold A'
  ) RETURNING id INTO booking_a;

  INSERT INTO public.tenant_instant_bookings (
    tenant_id, public_token, customer_id, assignee_user_id,
    starts_at, ends_at, duration_minutes, price_cents,
    customer_email, customer_name, title
  ) VALUES (
    workspace_id, slug || '-b', customer_id, assignee,
    timestamptz '2026-04-01 11:00:00+00', timestamptz '2026-04-01 13:00:00+00',
    120, 1000, slug || '@example.test', 'Advisor Customer', 'Hold B'
  ) RETURNING id INTO booking_b;

  INSERT INTO public.tenant_instant_bookings (
    tenant_id, public_token, customer_id, assignee_user_id,
    starts_at, ends_at, duration_minutes, price_cents,
    customer_email, customer_name, title
  ) VALUES (
    workspace_id, slug || '-c', customer_id, assignee,
    timestamptz '2026-04-01 12:00:00+00', timestamptz '2026-04-01 14:00:00+00',
    120, 1000, slug || '@example.test', 'Advisor Customer', 'Hold C'
  ) RETURNING id INTO booking_c;

  INSERT INTO public.tenant_booking_slot_locks (
    tenant_id, assignee_user_id, booking_id, starts_at, ends_at
  ) VALUES (
    workspace_id, assignee, booking_a,
    timestamptz '2026-04-01 10:00:00+00', timestamptz '2026-04-01 12:00:00+00'
  );

  BEGIN
    INSERT INTO public.tenant_booking_slot_locks (
      tenant_id, assignee_user_id, booking_id, starts_at, ends_at
    ) VALUES (
      workspace_id, assignee, booking_b,
      timestamptz '2026-04-01 11:00:00+00', timestamptz '2026-04-01 13:00:00+00'
    );
  EXCEPTION
    WHEN exclusion_violation THEN
      overlap_rejected := true;
  END;
  IF NOT overlap_rejected THEN
    RAISE EXCEPTION 'overlapping booking slot lock was not rejected';
  END IF;

  INSERT INTO public.tenant_booking_slot_locks (
    tenant_id, assignee_user_id, booking_id, starts_at, ends_at
  ) VALUES (
    workspace_id, assignee, booking_c,
    timestamptz '2026-04-01 12:00:00+00', timestamptz '2026-04-01 14:00:00+00'
  );

  -- service_role writes still fire the definer seed trigger after EXECUTE revoke.
  EXECUTE 'SET LOCAL ROLE service_role';
  INSERT INTO public.tenants (slug, name)
  VALUES (slug || 's', 'Advisor service role')
  RETURNING id INTO workspace_id;
  EXECUTE 'RESET ROLE';
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_referral_programs r WHERE r.tenant_id = workspace_id
  ) THEN
    RAISE EXCEPTION 'service_role tenant insert did not fire tenants_seed_referral_program';
  END IF;

  RAISE NOTICE 'Security advisor cleanup passed.';
END;
$$;

ROLLBACK;
