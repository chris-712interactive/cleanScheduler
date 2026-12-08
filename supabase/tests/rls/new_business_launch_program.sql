-- New Business Launch Program RLS.
-- A tenant owner and the anon role cannot read applications.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/new_business_launch_program.sql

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
  tenant_a uuid;
  visible integer;
  anon_select boolean;
  auth_select boolean;
BEGIN
  IF to_regclass('public.launch_program_applications') IS NULL THEN
    RAISE EXCEPTION 'launch program applications table is missing';
  END IF;

  SELECT has_table_privilege('anon', 'public.launch_program_applications', 'SELECT') INTO anon_select;
  SELECT has_table_privilege('authenticated', 'public.launch_program_applications', 'SELECT') INTO auth_select;
  IF anon_select OR auth_select THEN
    RAISE EXCEPTION 'anon or authenticated can select launch applications';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-launch-owner-' || owner_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlslaunch' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Launch')
  RETURNING id INTO tenant_a;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES (tenant_a, owner_id, 'owner', true);

  INSERT INTO public.launch_program_applications (
    cycle_month,
    business_legal_name,
    state_code,
    formed_on,
    registration_number,
    registration_key,
    owner_name,
    email,
    phone,
    city,
    services,
    plans_and_impact,
    proof_storage_path,
    proof_mime,
    proof_byte_size,
    status
  ) VALUES (
    date_trunc('month', now())::date,
    'RLS Launch Cleaning LLC',
    'WY',
    (now() - interval '30 days')::date,
    'RLS-1',
    'rls-1',
    'RLS Owner',
    'rls-launch-' || owner_id || '@example.test',
    '3075550100',
    'Casper',
    'House cleaning',
    'We will hire locally and serve households in Casper.',
    '2026-12-01/rls.pdf',
    'application/pdf',
    120,
    'submitted'
  );

  BEGIN
    EXECUTE 'SET LOCAL ROLE anon';
    SELECT count(*) INTO visible FROM public.launch_program_applications;
    IF visible IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'anon read launch applications (%)', visible;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  EXECUTE 'RESET ROLE';

  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config(
      'request.jwt.claims',
      json_build_object(
        'sub', owner_id::text,
        'role', 'authenticated',
        'app_metadata', json_build_object('app_role', 'employee', 'current_tenant_id', tenant_a::text)
      )::text,
      true
    );
    SELECT count(*) INTO visible FROM public.launch_program_applications;
    IF visible IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'tenant owner read launch applications (%)', visible;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
