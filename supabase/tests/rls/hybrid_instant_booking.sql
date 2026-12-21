-- Hybrid booking flag RLS. Existing modes stay valid. The per-customer flag
-- defaults off. Customers and cleaners cannot change it. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/hybrid_instant_booking.sql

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
    WHERE n.nspname = 'auth'
      AND c.relname = 'users'
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attnotnull
      AND NOT a.atthasdef
      AND a.attidentity = ''
      AND a.attgenerated = ''
  LOOP
    cols := array_append(cols, quote_ident(col));
    IF col = 'id' THEN
      vals := array_append(vals, quote_literal(p_id));
    ELSIF col = 'email' THEN
      vals := array_append(vals, quote_literal(p_email));
    ELSIF typ = 'uuid' THEN
      vals := array_append(vals, 'gen_random_uuid()');
    ELSIF typ = 'boolean' THEN
      vals := array_append(vals, 'false');
    ELSIF typ = 'jsonb' THEN
      vals := array_append(vals, quote_literal('{}') || '::jsonb');
    ELSIF typ LIKE 'timestamp%' THEN
      vals := array_append(vals, 'now()');
    ELSIF typ IN ('smallint', 'integer', 'bigint') THEN
      vals := array_append(vals, '0');
    ELSIF typ = 'text' OR typ LIKE 'character varying%' THEN
      vals := array_append(vals, quote_literal(''));
    ELSE
      RAISE EXCEPTION 'auth.users column % (%) has no test default', col, typ;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM unnest(cols) AS c(name) WHERE c.name = 'id') THEN
    cols := array_append(cols, 'id');
    vals := array_append(vals, quote_literal(p_id));
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'auth'
      AND table_name = 'users'
      AND column_name = 'email'
  ) AND NOT EXISTS (
    SELECT 1 FROM unnest(cols) AS c(name) WHERE c.name = 'email'
  ) THEN
    cols := array_append(cols, 'email');
    vals := array_append(vals, quote_literal(p_email));
  END IF;

  EXECUTE format(
    'insert into auth.users (%s) values (%s)',
    array_to_string(cols, ', '),
    array_to_string(vals, ', ')
  );
END;
$$;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  employee_id uuid := gen_random_uuid();
  customer_user uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  customer_a uuid;
  customer_insert uuid;
  identity_insert uuid;
  profile_a uuid;
  mode_a public.public_booking_mode;
  flag boolean;
  updated integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'public_booking_mode'
      AND e.enumlabel IN ('off', 'request', 'instant', 'hybrid')
    GROUP BY t.typname
    HAVING count(*) = 4
  ) THEN
    RAISE EXCEPTION 'public_booking_mode must keep off, request, instant, and add hybrid';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tenant_customer_profiles'
      AND column_name = 'instant_booking_allowed'
      AND column_default LIKE '%false%'
      AND is_nullable = 'NO'
  ) THEN
    RAISE EXCEPTION 'instant_booking_allowed must default false and be not null';
  END IF;

  IF has_column_privilege(
       'authenticated',
       'public.tenant_customer_profiles',
       'instant_booking_allowed',
       'UPDATE'
     ) THEN
    RAISE EXCEPTION 'authenticated must not update instant_booking_allowed';
  END IF;

  IF has_column_privilege(
       'anon',
       'public.tenant_customer_profiles',
       'instant_booking_allowed',
       'UPDATE'
     ) THEN
    RAISE EXCEPTION 'anon must not update instant_booking_allowed';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-hybrid-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-hybrid-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-hybrid-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(customer_user, 'rls-hybrid-customer-' || customer_user || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_owner, 'rls-hybrid-other-' || other_owner || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlshyba' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Hybrid A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlshybb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Hybrid B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_b, other_owner, 'owner', true);

  SELECT public_booking_mode INTO mode_a
  FROM public.tenant_operational_settings
  WHERE tenant_id = tenant_a;
  IF mode_a IS DISTINCT FROM 'request'::public.public_booking_mode THEN
    RAISE EXCEPTION 'new workspaces must stay on request booking, got %', mode_a;
  END IF;

  UPDATE public.tenant_operational_settings
  SET public_booking_mode = 'instant'
  WHERE tenant_id = tenant_a;
  UPDATE public.tenant_operational_settings
  SET public_booking_mode = 'off'
  WHERE tenant_id = tenant_b;
  UPDATE public.tenant_operational_settings
  SET public_booking_mode = 'hybrid'
  WHERE tenant_id = tenant_a;

  SELECT public_booking_mode INTO mode_a
  FROM public.tenant_operational_settings
  WHERE tenant_id = tenant_a;
  IF mode_a IS DISTINCT FROM 'hybrid'::public.public_booking_mode THEN
    RAISE EXCEPTION 'hybrid booking mode was not stored';
  END IF;

  INSERT INTO public.customer_identities (auth_user_id, email, full_name)
  VALUES (customer_user, 'rls-hybrid-customer-' || customer_user || '@example.test', 'Hybrid Customer')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;
  INSERT INTO public.customer_tenant_links (customer_identity_id, tenant_id, customer_id)
  VALUES (identity_a, tenant_a, customer_a);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-hybrid-insert-' || customer_user || '@example.test', 'Hybrid Insert')
  RETURNING id INTO identity_insert;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_insert, 'active')
  RETURNING id INTO customer_insert;

  INSERT INTO public.tenant_customer_profiles (tenant_id, customer_id)
  VALUES (tenant_a, customer_a)
  RETURNING id INTO profile_a;

  SELECT instant_booking_allowed INTO flag
  FROM public.tenant_customer_profiles
  WHERE id = profile_a;
  IF flag IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'new customer profiles must default instant_booking_allowed to false';
  END IF;

  UPDATE public.tenant_customer_profiles
  SET instant_booking_allowed = true
  WHERE id = profile_a;
  SELECT instant_booking_allowed INTO flag
  FROM public.tenant_customer_profiles
  WHERE id = profile_a;
  IF flag IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'table owner could not set instant_booking_allowed';
  END IF;

  UPDATE public.tenant_customer_profiles
  SET instant_booking_allowed = false
  WHERE id = profile_a;

  -- Supabase-style table grants. The trigger must still reject a cleaner.
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_customer_profiles TO authenticated;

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
  BEGIN
    UPDATE public.tenant_customer_profiles
    SET instant_booking_allowed = true
    WHERE id = profile_a;
    GET DIAGNOSTICS updated = ROW_COUNT;
    IF updated > 0 THEN
      RAISE EXCEPTION 'cleaner updated instant_booking_allowed';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%owner or admin%' AND SQLSTATE <> '42501' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    INSERT INTO public.tenant_customer_profiles (tenant_id, customer_id, instant_booking_allowed)
    VALUES (tenant_a, customer_insert, true);
    RAISE EXCEPTION 'cleaner inserted instant_booking_allowed = true';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN OTHERS THEN
      IF SQLERRM LIKE '%cleaner inserted%' THEN
        RAISE;
      END IF;
      IF SQLERRM NOT LIKE '%owner or admin%' AND SQLSTATE <> '42501' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    DELETE FROM public.tenant_customer_profiles WHERE id = profile_a;
    INSERT INTO public.tenant_customer_profiles (tenant_id, customer_id, instant_booking_allowed)
    VALUES (tenant_a, customer_a, true);
    RAISE EXCEPTION 'cleaner reinserted instant_booking_allowed = true';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN OTHERS THEN
      IF SQLERRM LIKE '%cleaner reinserted%' THEN
        RAISE;
      END IF;
      IF SQLERRM NOT LIKE '%owner or admin%' AND SQLSTATE <> '42501' THEN
        RAISE;
      END IF;
  END;

  SELECT instant_booking_allowed INTO flag
  FROM public.tenant_customer_profiles
  WHERE tenant_id = tenant_a
    AND customer_id IN (customer_a, customer_insert)
    AND instant_booking_allowed = true
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'cleaner left instant_booking_allowed = true';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', customer_user::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', customer_user::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'customer')
    )::text,
    true
  );
  BEGIN
    UPDATE public.tenant_customer_profiles
    SET instant_booking_allowed = true
    WHERE id = profile_a;
    GET DIAGNOSTICS updated = ROW_COUNT;
    IF updated > 0 THEN
      RAISE EXCEPTION 'customer updated instant_booking_allowed';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%owner or admin%' AND SQLSTATE <> '42501' THEN
        RAISE;
      END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub', other_owner::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', other_owner::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  BEGIN
    UPDATE public.tenant_customer_profiles
    SET instant_booking_allowed = true
    WHERE id = profile_a;
    GET DIAGNOSTICS updated = ROW_COUNT;
    IF updated > 0 THEN
      RAISE EXCEPTION 'cross-tenant owner updated instant_booking_allowed';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%owner or admin%' AND SQLSTATE <> '42501' THEN
        RAISE;
      END IF;
  END;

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
  BEGIN
    UPDATE public.tenant_customer_profiles
    SET instant_booking_allowed = false
    WHERE id = profile_a;
    GET DIAGNOSTICS updated = ROW_COUNT;
    -- Direct REST updates stay closed. The console writes through the service role
    -- after an owner/admin check. A successful owner REST write is also accepted
    -- when the office-member trigger allows it and a table grant exists.
    IF updated > 0 THEN
      SELECT instant_booking_allowed INTO flag
      FROM public.tenant_customer_profiles
      WHERE id = profile_a;
      IF flag IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'owner REST update did not persist';
      END IF;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%owner or admin%' AND SQLSTATE <> '42501' THEN
        RAISE;
      END IF;
  END;
END;
$$;

ROLLBACK;
