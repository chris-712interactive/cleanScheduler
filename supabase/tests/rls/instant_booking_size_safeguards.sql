-- Property-record cache RLS. A member can read their tenant's cached home
-- facts and cannot read another tenant. Authenticated cannot insert.
-- Anon has no privileges. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/instant_booking_size_safeguards.sql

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
  member_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  own_count integer;
  cross_count integer;
  slug_a text;
  slug_b text;
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'tenant_property_record_cache',
    'tenant_property_record_lookup_usage',
    'tenant_instant_booking_photos'
  ]
  LOOP
    IF to_regclass('public.' || table_name) IS NULL THEN
      RAISE EXCEPTION '% is missing', table_name;
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = table_name AND c.relrowsecurity
    ) THEN
      RAISE EXCEPTION '% RLS is not enabled', table_name;
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = table_name
        AND qual LIKE '%has_tenant_membership%'
    ) THEN
      RAISE EXCEPTION '% policy must keep has_tenant_membership', table_name;
    END IF;
    IF has_table_privilege('anon', 'public.' || table_name, 'SELECT')
       OR has_table_privilege('anon', 'public.' || table_name, 'INSERT') THEN
      RAISE EXCEPTION 'anon must not access %', table_name;
    END IF;
    IF NOT has_table_privilege('authenticated', 'public.' || table_name, 'SELECT') THEN
      RAISE EXCEPTION 'authenticated must be able to select %', table_name;
    END IF;
    IF has_table_privilege('authenticated', 'public.' || table_name, 'INSERT')
       OR has_table_privilege('authenticated', 'public.' || table_name, 'UPDATE')
       OR has_table_privilege('authenticated', 'public.' || table_name, 'DELETE') THEN
      RAISE EXCEPTION 'authenticated must not write %', table_name;
    END IF;
  END LOOP;

  IF to_regclass('public.tenant_memberships') IS NULL
     OR to_regclass('auth.users') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'property record RLS requires memberships, auth.users, auth.uid(), and role authenticated';
  END IF;

  slug_a := 'rlshs' || substr(replace(member_id::text, '-', ''), 1, 12);
  slug_b := 'rlshi' || substr(replace(member_id::text, '-', ''), 13, 12);
  PERFORM pg_temp.insert_auth_user(member_id, 'rls-home-size-' || member_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES (slug_a, 'RLS home size A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES (slug_b, 'RLS home size B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES (tenant_a, member_id, 'owner', true);

  INSERT INTO public.tenant_property_record_cache (
    tenant_id, address_key, display_address, bedrooms, bathrooms, sqft
  ) VALUES
    (tenant_a, '1 main st|austin|tx|78701', '1 Main St, Austin, TX 78701', 3, 2, 1500),
    (tenant_b, '9 other st|dallas|tx|75201', '9 Other St, Dallas, TX 75201', 4, 3, 2400);

  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT SELECT ON TABLE public.tenant_property_record_cache TO authenticated;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', member_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', member_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );

  SELECT count(*) INTO own_count
  FROM public.tenant_property_record_cache
  WHERE tenant_id = tenant_a;

  SELECT count(*) INTO cross_count
  FROM public.tenant_property_record_cache
  WHERE tenant_id = tenant_b;

  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'member should see their cached property record, saw %', own_count;
  END IF;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'member should not see the other tenant property record, saw %', cross_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_property_record_cache (
      tenant_id, address_key, display_address
    ) VALUES (
      tenant_a, '2 main st|austin|tx|78701', '2 Main St'
    );
    RAISE EXCEPTION 'authenticated insert should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
