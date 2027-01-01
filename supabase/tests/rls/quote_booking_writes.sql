-- Quote pipeline, acceptance, and instant-booking write RLS. Viewers, field
-- employees, inactive members, customer-portal users, and other workspaces
-- cannot insert, update, or delete. Owners and admins of the same workspace
-- can. Member reads stay open. Service role writes still succeed, covering
-- customer-portal signing and public booking. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/quote_booking_writes.sql

\set ON_ERROR_STOP on

BEGIN;

CREATE FUNCTION pg_temp.insert_auth_user(p_id uuid, p_email text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  col text;
  typ text;
  cols text[] := array[]::text[];
  vals text[] := array[]::text[];
BEGIN
  FOR col, typ IN
    SELECT a.attname, format_type(a.atttypid, a.atttypmod)
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'auth' AND c.relname = 'users' AND a.attnum > 0
      AND NOT a.attisdropped AND a.attnotnull AND NOT a.atthasdef
      AND a.attidentity = '' AND a.attgenerated = ''
  LOOP
    cols := array_append(cols, quote_ident(col));
    IF col = 'id' THEN vals := array_append(vals, quote_literal(p_id));
    ELSIF col = 'email' THEN vals := array_append(vals, quote_literal(p_email));
    ELSIF typ = 'uuid' THEN vals := array_append(vals, 'gen_random_uuid()');
    ELSIF typ = 'boolean' THEN vals := array_append(vals, 'false');
    ELSIF typ = 'jsonb' THEN vals := array_append(vals, quote_literal('{}') || '::jsonb');
    ELSIF typ LIKE 'timestamp%' THEN vals := array_append(vals, 'now()');
    ELSIF typ IN ('smallint', 'integer', 'bigint') THEN vals := array_append(vals, '0');
    ELSIF typ = 'text' OR typ LIKE 'character varying%' THEN vals := array_append(vals, quote_literal(''));
    ELSE RAISE EXCEPTION 'auth.users column % (%) has no test default', col, typ;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM unnest(cols) AS c(name) WHERE c.name = 'id') THEN
    cols := array_append(cols, 'id');
    vals := array_append(vals, quote_literal(p_id));
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'auth' AND table_name = 'users' AND column_name = 'email'
  ) AND NOT EXISTS (SELECT 1 FROM unnest(cols) AS c(name) WHERE c.name = 'email') THEN
    cols := array_append(cols, 'email');
    vals := array_append(vals, quote_literal(p_email));
  END IF;
  EXECUTE format('insert into auth.users (%s) values (%s)', array_to_string(cols, ', '), array_to_string(vals, ', '));
END;
$$;

CREATE FUNCTION pg_temp.act_as(p_user uuid, p_app_role text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', p_user::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', p_app_role)
    )::text,
    true
  );
END;
$$;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  employee_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  inactive_id uuid := gen_random_uuid();
  other_owner_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  customer_user_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  identity_b uuid;
  customer_a uuid;
  customer_b uuid;
  stage_a uuid;
  stage_b uuid;
  quote_a uuid;
  quote_open_a uuid;
  quote_b uuid;
  snapshot_a uuid;
  booking_a uuid;
  booking_b uuid;
  token_a text := 'rls-qbw-token-a';
  token_b text := 'rls-qbw-token-b';
  own_count integer;
  cross_count integer;
  changed integer;
  grant_id uuid;
BEGIN
  IF to_regclass('public.tenant_quote_pipeline_stages') IS NULL
     OR to_regclass('public.tenant_quote_acceptance_snapshots') IS NULL
     OR to_regclass('public.tenant_quote_acceptance_e_signatures') IS NULL
     OR to_regclass('public.tenant_instant_bookings') IS NULL
     OR to_regclass('public.tenant_instant_slot_tokens') IS NULL THEN
    RAISE EXCEPTION 'quote pipeline, acceptance, or instant booking table is missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quote_pipeline_stages'
      AND policyname = 'tenant_quote_pipeline_stages_member_all'
  ) THEN
    RAISE EXCEPTION 'tenant_quote_pipeline_stages_member_all is still present';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quote_pipeline_stages'
      AND policyname = 'tenant_quote_pipeline_stages_member_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_quote_pipeline_stages_member_read is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quote_acceptance_snapshots'
      AND policyname = 'tenant_quote_acceptance_snapshots_member_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_quote_acceptance_snapshots_member_read is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quote_acceptance_snapshots'
      AND policyname = 'tenant_quote_acceptance_snapshots_member_write'
  ) THEN
    RAISE EXCEPTION 'tenant_quote_acceptance_snapshots_member_write is still present';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quote_acceptance_e_signatures'
      AND policyname = 'tenant_quote_e_signatures_member_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_quote_e_signatures_member_read is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quote_acceptance_e_signatures'
      AND policyname = 'tenant_quote_e_signatures_member_write'
  ) THEN
    RAISE EXCEPTION 'tenant_quote_e_signatures_member_write is still present';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_instant_bookings'
      AND policyname = 'tenant_instant_bookings_member_all'
  ) THEN
    RAISE EXCEPTION 'tenant_instant_bookings_member_all is still present';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_instant_bookings'
      AND policyname = 'tenant_instant_bookings_member_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_instant_bookings_member_read is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_instant_slot_tokens'
      AND policyname = 'tenant_instant_slot_tokens_member_all'
  ) THEN
    RAISE EXCEPTION 'tenant_instant_slot_tokens_member_all is still present';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_instant_slot_tokens'
      AND policyname = 'tenant_instant_slot_tokens_member_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_instant_slot_tokens_member_read is missing';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_quote_pipeline_stages TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_quote_acceptance_snapshots TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_quote_acceptance_e_signatures TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_instant_bookings TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_instant_slot_tokens TO authenticated;
  GRANT SELECT ON TABLE public.tenant_quotes TO authenticated;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-qbw-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-qbw-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-qbw-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-qbw-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(inactive_id, 'rls-qbw-inactive-' || inactive_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_owner_id, 'rls-qbw-other-' || other_owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-qbw-staff-' || staff_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(customer_user_id, 'rls-qbw-customer-' || customer_user_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqbwa' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Quote Booking A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqbwb' || substr(replace(owner_id::text, '-', ''), 13, 12), 'RLS Quote Booking B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.customer_identities (email, full_name, auth_user_id)
  VALUES ('rls-qbw-customer-a-' || tenant_a || '@example.test', 'RLS Customer A', customer_user_id)
  RETURNING id INTO identity_a;
  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-qbw-customer-b-' || tenant_b || '@example.test', 'RLS Customer B')
  RETURNING id INTO identity_b;

  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_b, 'active')
  RETURNING id INTO customer_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_a, inactive_id, 'employee', false),
    (tenant_b, other_owner_id, 'owner', true);

  INSERT INTO public.tenant_quote_pipeline_stages (
    tenant_id, name, sort_order, is_system, system_status, on_enter_status
  )
  VALUES (tenant_a, 'Draft', 0, true, 'draft', 'draft')
  RETURNING id INTO stage_a;
  INSERT INTO public.tenant_quote_pipeline_stages (
    tenant_id, name, sort_order, is_system, system_status, on_enter_status
  )
  VALUES (tenant_b, 'Draft', 0, true, 'draft', 'draft')
  RETURNING id INTO stage_b;

  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id)
  VALUES (tenant_a, customer_a, 'Office quote', stage_a)
  RETURNING id INTO quote_a;
  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id)
  VALUES (tenant_a, customer_a, 'Open quote', stage_a)
  RETURNING id INTO quote_open_a;
  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id)
  VALUES (tenant_b, customer_b, 'Other quote', stage_b)
  RETURNING id INTO quote_b;

  INSERT INTO public.tenant_quote_acceptance_snapshots (quote_id, tenant_id, payload)
  VALUES (quote_a, tenant_a, '{"title":"Office quote"}'::jsonb)
  RETURNING id INTO snapshot_a;

  INSERT INTO public.tenant_quote_acceptance_e_signatures (
    quote_id, tenant_id, signature_kind, typed_full_name
  )
  VALUES (quote_a, tenant_a, 'typed_name', 'Office Signer');

  INSERT INTO public.tenant_instant_bookings (
    tenant_id, public_token, customer_id, assignee_user_id,
    starts_at, ends_at, duration_minutes, price_cents,
    customer_email, customer_name, title
  ) VALUES (
    tenant_a, 'rls-qbw-booking-a', customer_a, owner_id,
    timestamptz '2026-04-01 10:00:00+00', timestamptz '2026-04-01 12:00:00+00',
    120, 1000, 'rls-qbw-a@example.test', 'RLS Customer A', 'Hold A'
  ) RETURNING id INTO booking_a;
  INSERT INTO public.tenant_instant_bookings (
    tenant_id, public_token, customer_id, assignee_user_id,
    starts_at, ends_at, duration_minutes, price_cents,
    customer_email, customer_name, title
  ) VALUES (
    tenant_b, 'rls-qbw-booking-b', customer_b, other_owner_id,
    timestamptz '2026-04-01 10:00:00+00', timestamptz '2026-04-01 12:00:00+00',
    120, 1000, 'rls-qbw-b@example.test', 'RLS Customer B', 'Hold B'
  ) RETURNING id INTO booking_b;

  INSERT INTO public.tenant_instant_slot_tokens (
    token, tenant_id, offer_id, assignee_user_id, starts_at, ends_at, expires_at
  ) VALUES (
    token_a, tenant_a, gen_random_uuid(), owner_id,
    timestamptz '2026-04-01 10:00:00+00', timestamptz '2026-04-01 12:00:00+00',
    now() + interval '20 minutes'
  );
  INSERT INTO public.tenant_instant_slot_tokens (
    token, tenant_id, offer_id, assignee_user_id, starts_at, ends_at, expires_at
  ) VALUES (
    token_b, tenant_b, gen_random_uuid(), other_owner_id,
    timestamptz '2026-04-01 10:00:00+00', timestamptz '2026-04-01 12:00:00+00',
    now() + interval '20 minutes'
  );

  EXECUTE 'SET LOCAL ROLE authenticated';

  PERFORM pg_temp.act_as(employee_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_b;
  IF own_count < 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee pipeline read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_quote_acceptance_snapshots WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee snapshot read missed own rows (%)', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_quote_acceptance_e_signatures WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee e-signature read missed own rows (%)', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_instant_bookings WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_instant_bookings WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee booking read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_instant_slot_tokens WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee slot token read missed own rows (%)', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quote_pipeline_stages (tenant_id, name, sort_order)
    VALUES (tenant_a, 'Employee stage', 9);
    RAISE EXCEPTION 'employee insert of a pipeline stage should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_quote_acceptance_snapshots (quote_id, tenant_id, payload)
    VALUES (quote_open_a, tenant_a, '{"title":"stolen"}'::jsonb);
    RAISE EXCEPTION 'employee insert of a snapshot should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_quote_acceptance_e_signatures (
      quote_id, tenant_id, signature_kind, typed_full_name
    )
    VALUES (quote_open_a, tenant_a, 'typed_name', 'Employee Signer');
    RAISE EXCEPTION 'employee insert of an e-signature should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_instant_bookings (
      tenant_id, public_token, customer_id, assignee_user_id,
      starts_at, ends_at, duration_minutes, price_cents,
      customer_email, customer_name, title
    ) VALUES (
      tenant_a, 'rls-qbw-employee', customer_a, employee_id,
      timestamptz '2026-04-02 10:00:00+00', timestamptz '2026-04-02 12:00:00+00',
      120, 1000, 'rls-qbw-a@example.test', 'RLS Customer A', 'Employee hold'
    );
    RAISE EXCEPTION 'employee insert of a booking should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_instant_slot_tokens (
      token, tenant_id, offer_id, assignee_user_id, starts_at, ends_at, expires_at
    ) VALUES (
      'rls-qbw-employee-token', tenant_a, gen_random_uuid(), employee_id,
      timestamptz '2026-04-02 10:00:00+00', timestamptz '2026-04-02 12:00:00+00',
      now() + interval '20 minutes'
    );
    RAISE EXCEPTION 'employee insert of a slot token should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.tenant_quote_pipeline_stages SET name = 'Hacked' WHERE id = stage_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'employee update changed % pipeline stages', changed;
  END IF;
  UPDATE public.tenant_instant_bookings SET title = 'Hacked' WHERE id = booking_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'employee update changed % bookings', changed;
  END IF;
  DELETE FROM public.tenant_instant_slot_tokens WHERE token = token_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'employee delete removed % slot tokens', changed;
  END IF;

  PERFORM pg_temp.act_as(viewer_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_a;
  IF own_count < 1 THEN
    RAISE EXCEPTION 'viewer pipeline read missed own rows (%)', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quote_pipeline_stages (tenant_id, name, sort_order)
    VALUES (tenant_a, 'Viewer stage', 8);
    RAISE EXCEPTION 'viewer insert of a pipeline stage should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.tenant_quote_acceptance_snapshots SET payload = '{"title":"viewer"}'::jsonb WHERE id = snapshot_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'viewer update changed % snapshots', changed;
  END IF;
  UPDATE public.tenant_quote_acceptance_e_signatures SET typed_full_name = 'Viewer' WHERE quote_id = quote_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'viewer update changed % e-signatures', changed;
  END IF;
  DELETE FROM public.tenant_instant_bookings WHERE id = booking_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'viewer delete removed % bookings', changed;
  END IF;

  PERFORM pg_temp.act_as(inactive_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'inactive member read % pipeline stages', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quote_pipeline_stages (tenant_id, name, sort_order)
    VALUES (tenant_a, 'Inactive stage', 7);
    RAISE EXCEPTION 'inactive member insert of a pipeline stage should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM pg_temp.act_as(other_owner_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_instant_bookings WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace owner read tenant A rows (stages %, bookings %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quote_pipeline_stages (tenant_id, name, sort_order)
    VALUES (tenant_a, 'Stolen stage', 6);
    RAISE EXCEPTION 'other workspace owner insert of a pipeline stage should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.tenant_instant_slot_tokens SET expires_at = now() WHERE token = token_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'other workspace owner update changed % slot tokens', changed;
  END IF;

  PERFORM pg_temp.act_as(customer_user_id, 'customer');
  SELECT count(*) INTO own_count FROM public.tenant_quote_acceptance_e_signatures WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'customer portal user read % e-signatures', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quote_acceptance_e_signatures (
      quote_id, tenant_id, signature_kind, typed_full_name
    )
    VALUES (quote_open_a, tenant_a, 'typed_name', 'Portal Signer');
    RAISE EXCEPTION 'customer portal insert of an e-signature should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN raise_exception THEN
      IF SQLERRM LIKE '%quote not found%' THEN
        NULL;
      ELSE
        RAISE;
      END IF;
  END;
  BEGIN
    INSERT INTO public.tenant_instant_slot_tokens (
      token, tenant_id, offer_id, assignee_user_id, starts_at, ends_at, expires_at
    ) VALUES (
      'rls-qbw-customer-token', tenant_a, gen_random_uuid(), owner_id,
      timestamptz '2026-04-03 10:00:00+00', timestamptz '2026-04-03 12:00:00+00',
      now() + interval '20 minutes'
    );
    RAISE EXCEPTION 'customer portal insert of a slot token should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM pg_temp.act_as(owner_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_b;
  IF own_count < 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner pipeline read leaked (own %, other %)', own_count, cross_count;
  END IF;
  INSERT INTO public.tenant_quote_pipeline_stages (tenant_id, name, sort_order)
  VALUES (tenant_a, 'Owner stage', 5);
  UPDATE public.tenant_quote_pipeline_stages SET name = 'Owner renamed' WHERE id = stage_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner update changed % pipeline stages', changed;
  END IF;
  UPDATE public.tenant_instant_bookings SET title = 'Owner hold' WHERE id = booking_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner update changed % bookings', changed;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quote_pipeline_stages (tenant_id, name, sort_order)
    VALUES (tenant_b, 'Cross stage', 4);
    RAISE EXCEPTION 'owner insert into another workspace should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM pg_temp.act_as(admin_id, 'employee');
  INSERT INTO public.tenant_instant_slot_tokens (
    token, tenant_id, offer_id, assignee_user_id, starts_at, ends_at, expires_at
  ) VALUES (
    'rls-qbw-admin-token', tenant_a, gen_random_uuid(), admin_id,
    timestamptz '2026-04-04 10:00:00+00', timestamptz '2026-04-04 12:00:00+00',
    now() + interval '20 minutes'
  );
  UPDATE public.tenant_quote_acceptance_snapshots SET payload = '{"title":"Admin"}'::jsonb WHERE id = snapshot_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin update changed % snapshots', changed;
  END IF;
  DELETE FROM public.tenant_quote_pipeline_stages
  WHERE tenant_id = tenant_a AND name = 'Owner stage';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin delete removed % pipeline stages', changed;
  END IF;
  DELETE FROM public.tenant_instant_slot_tokens WHERE token = 'rls-qbw-admin-token';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin delete removed % slot tokens', changed;
  END IF;

  PERFORM pg_temp.act_as(staff_id, 'admin');
  SELECT count(*) INTO own_count FROM public.tenant_quote_pipeline_stages WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'platform admin without a support session read % pipeline stages', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quote_pipeline_stages (tenant_id, name, sort_order)
    VALUES (tenant_a, 'Staff stage', 3);
    RAISE EXCEPTION 'platform admin without a support session inserted a pipeline stage';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  RESET ROLE;
  INSERT INTO public.tenant_support_access_grants (
    tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
  ) VALUES (
    tenant_a, owner_id, 240, now(), now() + interval '4 hours'
  ) RETURNING id INTO grant_id;
  INSERT INTO public.masquerade_sessions (
    admin_user_id, target_tenant_id, started_at, consent_grant_id
  ) VALUES (
    staff_id, tenant_a, now(), grant_id
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.act_as(staff_id, 'admin');
  SELECT count(*) INTO own_count FROM public.tenant_instant_bookings WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_instant_bookings WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'support session booking read leaked (session %, other %)', own_count, cross_count;
  END IF;
  UPDATE public.tenant_instant_bookings SET title = 'Support hold' WHERE id = booking_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'support session update changed % bookings', changed;
  END IF;

  RESET ROLE;
  EXECUTE 'SET LOCAL ROLE service_role';
  INSERT INTO public.tenant_quote_acceptance_e_signatures (
    quote_id, tenant_id, signature_kind, typed_full_name
  )
  VALUES (quote_b, tenant_b, 'typed_name', 'Portal Signer');
  INSERT INTO public.tenant_instant_slot_tokens (
    token, tenant_id, offer_id, assignee_user_id, starts_at, ends_at, expires_at
  ) VALUES (
    'rls-qbw-public-token', tenant_a, gen_random_uuid(), owner_id,
    timestamptz '2026-04-05 10:00:00+00', timestamptz '2026-04-05 12:00:00+00',
    now() + interval '20 minutes'
  );
  INSERT INTO public.tenant_instant_bookings (
    tenant_id, public_token, customer_id, assignee_user_id,
    starts_at, ends_at, duration_minutes, price_cents,
    customer_email, customer_name, title
  ) VALUES (
    tenant_a, 'rls-qbw-public-booking', customer_a, owner_id,
    timestamptz '2026-04-05 10:00:00+00', timestamptz '2026-04-05 12:00:00+00',
    120, 1000, 'rls-qbw-a@example.test', 'RLS Customer A', 'Public hold'
  );
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_quote_acceptance_e_signatures
    WHERE quote_id = quote_b AND typed_full_name = 'Portal Signer'
  ) THEN
    RAISE EXCEPTION 'service role could not insert a customer e-signature';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_instant_slot_tokens WHERE token = 'rls-qbw-public-token'
  ) THEN
    RAISE EXCEPTION 'service role could not insert a public slot token';
  END IF;

  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_quote_pipeline_stages WHERE id = stage_a AND name = 'Owner renamed'
  ) THEN
    RAISE EXCEPTION 'owner pipeline rename did not persist';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_instant_bookings WHERE id = booking_b AND title <> 'Hold B'
  ) THEN
    RAISE EXCEPTION 'tenant B booking was changed';
  END IF;
  IF quote_b IS NULL OR quote_open_a IS NULL OR booking_b IS NULL OR stage_b IS NULL THEN
    RAISE EXCEPTION 'quote booking fixture was incomplete';
  END IF;
END;
$$;

ROLLBACK;
