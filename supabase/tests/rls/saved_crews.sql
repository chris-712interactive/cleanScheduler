-- Saved crew RLS. Members of the workspace can read. Owners and admins write.
-- A member of another workspace reads nothing. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/saved_crews.sql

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

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  employee_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  inactive_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  membership_a uuid;
  membership_b uuid;
  membership_owner uuid;
  membership_admin uuid;
  crew_a uuid;
  crew_b uuid;
  book_customer uuid;
  series_id uuid;
  own_count integer;
  cross_count integer;
  updated_count integer;
  grant_id uuid;
BEGIN
  IF to_regclass('public.tenant_crews') IS NULL OR to_regclass('public.tenant_crew_members') IS NULL THEN
    RAISE EXCEPTION 'saved crew tables are missing';
  END IF;

  IF NOT (
    SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('tenant_crews', 'tenant_crew_members')
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled and forced on both saved crew tables';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN ('tenant_crews', 'tenant_crew_members')
      AND grantee IN ('anon', 'public')
  ) THEN
    RAISE EXCEPTION 'anon or public can access saved crew tables';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('enforce_saved_crew_tenant', 'enforce_saved_crew_member_scope')
      AND (
        NOT p.prosecdef
        OR p.proconfig IS NULL
        OR NOT (p.proconfig @> ARRAY['search_path=public'])
      )
  ) THEN
    RAISE EXCEPTION 'saved crew trigger functions must be security definer with search_path=public';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.enforce_saved_crew_member_scope()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.enforce_saved_crew_member_scope()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.enforce_saved_crew_member_scope()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.enforce_saved_crew_tenant()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.enforce_saved_crew_tenant()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.enforce_saved_crew_tenant()', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'saved crew trigger execute grants are wrong';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-crew-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-crew-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-crew-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-crew-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_id, 'rls-crew-other-' || other_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(inactive_id, 'rls-crew-inactive-' || inactive_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(customer_id, 'rls-crew-customer-' || customer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-crew-staff-' || staff_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscrewa' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Crew A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscrewb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Crew B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_a, inactive_id, 'owner', false),
    (tenant_b, other_id, 'owner', true);

  SELECT id INTO membership_a
  FROM public.tenant_memberships
  WHERE tenant_id = tenant_a AND user_id = employee_id;
  SELECT id INTO membership_b
  FROM public.tenant_memberships
  WHERE tenant_id = tenant_b AND user_id = other_id;
  SELECT id INTO membership_owner
  FROM public.tenant_memberships
  WHERE tenant_id = tenant_a AND user_id = owner_id;
  SELECT id INTO membership_admin
  FROM public.tenant_memberships
  WHERE tenant_id = tenant_a AND user_id = admin_id;

  INSERT INTO public.customer_identities (auth_user_id, email, full_name)
  VALUES (customer_id, 'rls-crew-customer-' || customer_id || '@example.test', 'Pat Customer');
  INSERT INTO public.customers (tenant_id, customer_identity_id)
  SELECT tenant_a, id FROM public.customer_identities WHERE auth_user_id = customer_id;
  INSERT INTO public.customer_tenant_links (customer_identity_id, tenant_id, customer_id)
  SELECT ci.id, tenant_a, c.id
  FROM public.customer_identities ci
  JOIN public.customers c ON c.customer_identity_id = ci.id
  WHERE ci.auth_user_id = customer_id;

  INSERT INTO public.tenant_crews (tenant_id, name, color)
  VALUES (tenant_a, 'Team A', 'teal')
  RETURNING id INTO crew_a;
  INSERT INTO public.tenant_crews (tenant_id, name)
  VALUES (tenant_b, 'Team Other')
  RETURNING id INTO crew_b;
  INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
  VALUES (crew_a, membership_a, tenant_a);

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'recurring_appointment_rules'
      AND column_name = 'saved_crew_id'
  ) THEN
    RAISE EXCEPTION 'recurring series saved crew column is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'enforce_recurring_rule_saved_crew'
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public']
  ) THEN
    RAISE EXCEPTION 'series saved crew trigger must be security definer with search_path=public';
  END IF;

  IF position(
    'saved_crew_id' in pg_get_functiondef('public.split_recurring_series(uuid,uuid,jsonb)'::regprocedure)
  ) = 0 THEN
    RAISE EXCEPTION 'split_recurring_series does not keep saved_crew_id';
  END IF;

  SELECT id INTO book_customer FROM public.customers WHERE tenant_id = tenant_a LIMIT 1;
  INSERT INTO public.recurring_appointment_rules (
    tenant_id, customer_id, title, rrule_definition, anchor_starts_at
  ) VALUES (
    tenant_a, book_customer, 'Weekly', 'FREQ=WEEKLY;BYDAY=MO', now()
  ) RETURNING id INTO series_id;

  UPDATE public.recurring_appointment_rules
  SET saved_crew_id = crew_a
  WHERE id = series_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.recurring_appointment_rules
    WHERE id = series_id AND saved_crew_id = crew_a
  ) THEN
    RAISE EXCEPTION 'same-tenant saved crew was not stored on the series';
  END IF;

  BEGIN
    UPDATE public.recurring_appointment_rules
    SET saved_crew_id = crew_b
    WHERE id = series_id;
    RAISE EXCEPTION 'cross-tenant saved crew was stored on the series';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%saved crew must belong%' THEN
        RAISE;
      END IF;
  END;

  UPDATE public.recurring_appointment_rules
  SET saved_crew_id = null
  WHERE id = series_id;

  BEGIN
    INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
    VALUES (crew_a, membership_b, tenant_a);
    RAISE EXCEPTION 'cross-tenant membership was inserted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%membership must belong%' THEN
        RAISE;
      END IF;
  END;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', employee_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', employee_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.tenant_crews WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_crews WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee crew read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_crew_members WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee crew member read failed (% )', own_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_crews (tenant_id, name) VALUES (tenant_a, 'Nope');
    RAISE EXCEPTION 'employee insert should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    UPDATE public.recurring_appointment_rules
    SET saved_crew_id = crew_a
    WHERE id = series_id;
    RAISE EXCEPTION 'employee set a saved crew on a series';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%only an owner or admin%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    UPDATE public.tenant_crews SET name = 'Changed' WHERE id = crew_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'employee update changed % crew rows', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', viewer_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_crews WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'viewer could not read the crew (% )', own_count;
  END IF;
  BEGIN
    DELETE FROM public.tenant_crew_members WHERE crew_id = crew_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'viewer delete removed % crew members', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', other_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee'),
      'user_metadata', json_build_object('tenant_role', 'owner', 'current_tenant_id', tenant_a)
    )::text,
    true
  );
  SELECT count(*) INTO cross_count FROM public.tenant_crews WHERE tenant_id = tenant_a;
  SELECT count(*) INTO own_count FROM public.tenant_crews WHERE tenant_id = tenant_b;
  IF cross_count IS DISTINCT FROM 0 OR own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'other workspace read leaked (A %, B %)', cross_count, own_count;
  END IF;
  SELECT count(*) INTO cross_count FROM public.tenant_crew_members WHERE tenant_id = tenant_a;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace read % crew members', cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_crews (tenant_id, name) VALUES (tenant_a, 'Forged');
    RAISE EXCEPTION 'other workspace inserted a crew from forged user_metadata';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    UPDATE public.tenant_crews SET name = 'Hijack' WHERE id = crew_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'other workspace updated % crews', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', admin_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  UPDATE public.tenant_crews SET color = 'amber' WHERE id = crew_a;
  UPDATE public.recurring_appointment_rules
  SET saved_crew_id = crew_a
  WHERE id = series_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.recurring_appointment_rules
    WHERE id = series_id AND saved_crew_id = crew_a
  ) THEN
    RAISE EXCEPTION 'admin could not assign the saved crew to the series';
  END IF;
  UPDATE public.recurring_appointment_rules
  SET saved_crew_id = null
  WHERE id = series_id;
  IF EXISTS (
    SELECT 1 FROM public.recurring_appointment_rules
    WHERE id = series_id AND saved_crew_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'admin could not clear the saved crew on the series';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_crews WHERE id = crew_a AND color = 'amber'
  ) THEN
    RAISE EXCEPTION 'admin could not recolor the crew';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', owner_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  INSERT INTO public.tenant_crews (tenant_id, name, color)
  VALUES (tenant_a, 'Team B', 'green');
  IF (SELECT count(*) FROM public.tenant_crews WHERE tenant_id = tenant_a) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'owner could not create a crew';
  END IF;
  INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
  VALUES (crew_a, membership_owner, tenant_a);
  BEGIN
    INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
    VALUES (crew_a, membership_b, tenant_a);
    RAISE EXCEPTION 'owner inserted another tenant membership';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%membership must belong%' THEN
        RAISE;
      END IF;
  END;
  BEGIN
    INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
    VALUES (crew_b, membership_owner, tenant_a);
    RAISE EXCEPTION 'owner attached another tenant crew';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%crew must belong%' THEN
        RAISE;
      END IF;
  END;
  BEGIN
    INSERT INTO public.tenant_crews (tenant_id, name) VALUES (tenant_b, 'Stolen');
    RAISE EXCEPTION 'owner inserted a crew into another workspace';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', inactive_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', inactive_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee', 'tenant_role', 'owner')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_crews;
  SELECT count(*) INTO cross_count FROM public.tenant_crew_members;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'inactive member read saved crews (crews %, members %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_crews (tenant_id, name) VALUES (tenant_a, 'Inactive write');
    RAISE EXCEPTION 'inactive member inserted a crew';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', customer_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', customer_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'customer', 'tenant_role', 'owner')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_crews;
  SELECT count(*) INTO cross_count FROM public.tenant_crew_members;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'customer portal user read saved crews (crews %, members %)', own_count, cross_count;
  END IF;
  BEGIN
    DELETE FROM public.tenant_crew_members WHERE crew_id = crew_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'customer portal user deleted % crew members', updated_count;
    END IF;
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
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', staff_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'admin')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_crews WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_crews WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'support session read the wrong crews (session %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_crew_members WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_crew_members WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'support session read the wrong members (session %, other %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_crews (tenant_id, name) VALUES (tenant_a, 'Support write');
    RAISE EXCEPTION 'support session inserted a crew';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  RESET ROLE;
  EXECUTE 'SET LOCAL ROLE service_role';
  INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
  VALUES (crew_a, membership_admin, tenant_a);
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_crew_members
    WHERE crew_id = crew_a AND membership_id = membership_admin
  ) THEN
    RAISE EXCEPTION 'service role could not insert a same-tenant crew member';
  END IF;
END;
$$;

ROLLBACK;
