-- Support push subscription RLS.
-- Owners and admins manage their own workspace rows. Platform admins manage
-- their own platform rows. Employees, viewers, other workspaces, and anon do not.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/support_push_subscriptions.sql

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
  staff_id uuid := gen_random_uuid();
  sales_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  own_count integer;
  endpoint_owner text := 'https://push.example.test/owner';
  endpoint_admin text := 'https://push.example.test/admin';
  endpoint_staff text := 'https://push.example.test/staff';
  key_p256 text := repeat('ab', 20);
  key_auth text := repeat('cd', 11);
BEGIN
  IF to_regclass('public.support_push_subscriptions') IS NULL THEN
    RAISE EXCEPTION 'support_push_subscriptions is missing';
  END IF;

  IF NOT (
    SELECT c.relrowsecurity AND c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'support_push_subscriptions'
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled and forced on support_push_subscriptions';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'support_push_subscriptions'
      AND grantee IN ('anon', 'public')
  ) THEN
    RAISE EXCEPTION 'anon or public can access support push subscriptions';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.support_push_subscriptions', 'INSERT')
     OR NOT has_table_privilege('authenticated', 'public.support_push_subscriptions', 'DELETE')
     OR NOT has_table_privilege('service_role', 'public.support_push_subscriptions', 'SELECT')
     OR has_table_privilege('anon', 'public.support_push_subscriptions', 'SELECT')
  THEN
    RAISE EXCEPTION 'support push grants are wrong';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'enforce_support_push_subscription_scope'
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public']
  ) THEN
    RAISE EXCEPTION 'support push trigger must be security definer with search_path=public';
  END IF;

  IF has_function_privilege('anon', 'public.enforce_support_push_subscription_scope()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.enforce_support_push_subscription_scope()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.enforce_support_push_subscription_scope()', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'support push trigger execute grants are wrong';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-push-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-push-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-push-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-push-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_id, 'rls-push-other-' || other_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(inactive_id, 'rls-push-inactive-' || inactive_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-push-staff-' || staff_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(sales_id, 'rls-push-sales-' || sales_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlspusha' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Push A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlspushb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Push B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_a, inactive_id, 'owner', false),
    (tenant_b, other_id, 'owner', true);

  INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
  VALUES
    (owner_id, 'tenant_office', tenant_a, endpoint_owner, key_p256, key_auth),
    (admin_id, 'tenant_office', tenant_a, endpoint_admin, key_p256, key_auth),
    (staff_id, 'platform_admin', null, endpoint_staff, key_p256, key_auth);

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', owner_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.support_push_subscriptions;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner saw % push rows, expected only their own', own_count;
  END IF;

  INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
  VALUES (owner_id, 'tenant_office', tenant_a, 'https://push.example.test/owner-2', key_p256, key_auth);

  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (admin_id, 'tenant_office', tenant_a, 'https://push.example.test/stolen', key_p256, key_auth);
    RAISE EXCEPTION 'owner inserted a row for another user';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (owner_id, 'tenant_office', tenant_b, 'https://push.example.test/cross', key_p256, key_auth);
    RAISE EXCEPTION 'owner inserted a row for another workspace';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (owner_id, 'platform_admin', null, 'https://push.example.test/platform-owner', key_p256, key_auth);
    RAISE EXCEPTION 'office owner inserted a platform subscription';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  UPDATE public.support_push_subscriptions
  SET user_agent = 'owner-browser'
  WHERE endpoint = endpoint_owner;
  IF NOT EXISTS (
    SELECT 1 FROM public.support_push_subscriptions
    WHERE endpoint = endpoint_owner AND user_agent = 'owner-browser'
  ) THEN
    RAISE EXCEPTION 'owner could not update their subscription';
  END IF;

  BEGIN
    UPDATE public.support_push_subscriptions
    SET user_id = admin_id
    WHERE endpoint = endpoint_owner;
    RAISE EXCEPTION 'owner changed the subscription user';
  EXCEPTION
    WHEN insufficient_privilege OR raise_exception THEN
      IF SQLERRM LIKE '%changed the subscription user%' THEN
        RAISE;
      END IF;
  END;

  DELETE FROM public.support_push_subscriptions WHERE endpoint = endpoint_admin;
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.support_push_subscriptions WHERE endpoint = endpoint_admin
  ) THEN
    RAISE EXCEPTION 'owner deleted another user subscription';
  END IF;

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
  SELECT count(*) INTO own_count FROM public.support_push_subscriptions;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee read % push rows', own_count;
  END IF;
  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (employee_id, 'tenant_office', tenant_a, 'https://push.example.test/employee', key_p256, key_auth);
    RAISE EXCEPTION 'employee inserted a subscription';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  RESET ROLE;
  INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
  VALUES (employee_id, 'tenant_office', tenant_a, 'https://push.example.test/former-office', key_p256, key_auth);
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
  DELETE FROM public.support_push_subscriptions WHERE endpoint = 'https://push.example.test/former-office';
  DELETE FROM public.support_push_subscriptions WHERE endpoint = endpoint_owner;
  RESET ROLE;
  IF EXISTS (
    SELECT 1 FROM public.support_push_subscriptions
    WHERE endpoint = 'https://push.example.test/former-office'
  ) THEN
    RAISE EXCEPTION 'demoted member could not delete their own subscription';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.support_push_subscriptions WHERE endpoint = endpoint_owner
  ) THEN
    RAISE EXCEPTION 'demoted member deleted another user subscription';
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', viewer_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (viewer_id, 'tenant_office', tenant_a, 'https://push.example.test/viewer', key_p256, key_auth);
    RAISE EXCEPTION 'viewer inserted a subscription';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', inactive_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', inactive_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (inactive_id, 'tenant_office', tenant_a, 'https://push.example.test/inactive', key_p256, key_auth);
    RAISE EXCEPTION 'inactive owner inserted a subscription';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', other_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.support_push_subscriptions WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace read % rows', own_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', staff_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'admin')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.support_push_subscriptions WHERE audience = 'platform_admin';
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'platform admin saw % platform rows', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.support_push_subscriptions WHERE audience = 'tenant_office';
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'platform admin saw office rows';
  END IF;
  INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
  VALUES (staff_id, 'platform_admin', null, 'https://push.example.test/staff-2', key_p256, key_auth);
  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (staff_id, 'tenant_office', tenant_a, 'https://push.example.test/staff-office', key_p256, key_auth);
    RAISE EXCEPTION 'platform admin inserted an office subscription without membership';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  RESET ROLE;
  INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
  VALUES (sales_id, 'platform_admin', null, 'https://push.example.test/former-staff', key_p256, key_auth);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', sales_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', sales_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'sales')
    )::text,
    true
  );
  DELETE FROM public.support_push_subscriptions WHERE endpoint = 'https://push.example.test/former-staff';
  DELETE FROM public.support_push_subscriptions WHERE endpoint = endpoint_staff;
  RESET ROLE;
  IF EXISTS (
    SELECT 1 FROM public.support_push_subscriptions
    WHERE endpoint = 'https://push.example.test/former-staff'
  ) THEN
    RAISE EXCEPTION 'former platform admin could not delete their own subscription';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.support_push_subscriptions WHERE endpoint = endpoint_staff
  ) THEN
    RAISE EXCEPTION 'former platform admin deleted another subscription';
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', sales_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', sales_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'sales')
    )::text,
    true
  );
  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (sales_id, 'platform_admin', null, 'https://push.example.test/sales', key_p256, key_auth);
    RAISE EXCEPTION 'sales inserted a platform subscription';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  RESET ROLE;
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (owner_id, 'tenant_office', tenant_a, 'https://push.example.test/anon', key_p256, key_auth);
    RAISE EXCEPTION 'anon inserted a subscription';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  RESET ROLE;
  EXECUTE 'SET LOCAL ROLE service_role';
  BEGIN
    INSERT INTO public.support_push_subscriptions (user_id, audience, tenant_id, endpoint, p256dh, auth_key)
    VALUES (owner_id, 'platform_admin', tenant_a, 'https://push.example.test/bad-scope', key_p256, key_auth);
    RAISE EXCEPTION 'service role stored a mixed audience';
  EXCEPTION
    WHEN check_violation OR raise_exception THEN
      IF SQLERRM LIKE '%mixed audience%' THEN
        RAISE;
      END IF;
  END;
END;
$$;

ROLLBACK;
