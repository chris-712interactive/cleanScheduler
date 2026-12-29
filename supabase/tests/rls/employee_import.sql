-- Employee import roster RLS. Office members of the workspace can read.
-- Field employees, viewers, and another workspace read nothing.
-- Authenticated clients cannot write the roster. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/employee_import.sql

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
  employee_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  own_count integer;
  cross_count integer;
BEGIN
  IF to_regclass('public.tenant_imported_employees') IS NULL THEN
    RAISE EXCEPTION 'tenant_imported_employees is missing';
  END IF;

  IF NOT (
    SELECT c.relrowsecurity AND c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'tenant_imported_employees'
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled and forced on tenant_imported_employees';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'tenant_imported_employees'
      AND grantee IN ('anon', 'public')
  ) THEN
    RAISE EXCEPTION 'anon or public can access tenant_imported_employees';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'tenant_imported_employees'
      AND grantee = 'authenticated'
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
  ) THEN
    RAISE EXCEPTION 'authenticated can write tenant_imported_employees';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'tenant_imported_employees'
      AND indexdef ILIKE '%unique%'
      AND indexname <> 'tenant_imported_employees_pkey'
  ) THEN
    RAISE EXCEPTION 'employee import roster must not add a unique index besides the primary key';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'split_recurring_series'
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public']
  ) THEN
    RAISE EXCEPTION 'split_recurring_series must stay security definer with search_path=public';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-emp-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-emp-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-emp-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_id, 'rls-emp-other-' || other_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsempa' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Employee A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsempb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Employee B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_b, other_id, 'owner', true);

  INSERT INTO public.tenant_imported_employees (
    tenant_id, full_name, email_normalized, source
  ) VALUES
    (tenant_a, 'Casey Import', 'casey.import@example.test', 'csv'),
    (tenant_b, 'Other Import', 'other.import@example.test', 'csv');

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
  SELECT count(*) INTO own_count FROM public.tenant_imported_employees WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_imported_employees WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner roster read leaked (own %, other %)', own_count, cross_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_imported_employees (tenant_id, full_name, email_normalized, source)
    VALUES (tenant_a, 'Nope', 'nope@example.test', 'csv');
    RAISE EXCEPTION 'authenticated owner inserted a roster row';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', employee_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', employee_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_imported_employees WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'field employee read % roster rows', own_count;
  END IF;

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
  SELECT count(*) INTO own_count FROM public.tenant_imported_employees WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer read % roster rows', own_count;
  END IF;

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
  SELECT count(*) INTO cross_count FROM public.tenant_imported_employees WHERE tenant_id = tenant_a;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace read % roster rows', cross_count;
  END IF;
END;
$$;

ROLLBACK;
