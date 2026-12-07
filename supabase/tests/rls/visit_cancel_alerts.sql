-- Visit alert RLS. An owner reads office alerts for their workspace only.
-- An employee reads their own cleaner alert and not the office alert.
-- Authenticated cannot insert. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/visit_cancel_alerts.sql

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
  cleaner_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  own_count integer;
  cross_count integer;
  auth_insert boolean;
BEGIN
  IF to_regclass('public.tenant_visit_alerts') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'visit alert table or the authenticated role is missing';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-alert-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(cleaner_id, 'rls-alert-cleaner-' || cleaner_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsalerta' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Alert A')
  RETURNING id INTO tenant_a;

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsalertb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Alert B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, cleaner_id, 'employee', true);

  INSERT INTO public.tenant_visit_alerts (tenant_id, visit_id, kind, user_id, title, body)
  VALUES
    (tenant_a, gen_random_uuid(), 'visit_cancelled', null, 'Office', 'Cancelled'),
    (tenant_a, gen_random_uuid(), 'visit_cancelled', cleaner_id, 'Cleaner', 'Your visit'),
    (tenant_b, gen_random_uuid(), 'payment_failed', null, 'Other', 'Other office');

  SELECT has_table_privilege('authenticated', 'public.tenant_visit_alerts', 'INSERT') INTO auth_insert;
  IF auth_insert THEN
    RAISE EXCEPTION 'authenticated must not insert visit alerts';
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.tenant_visit_alerts WHERE tenant_id = tenant_a AND user_id IS NULL;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_alerts WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'office alert read leaked (own %, other %)', own_count, cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', cleaner_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', cleaner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.tenant_visit_alerts WHERE user_id = cleaner_id;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_alerts WHERE user_id IS NULL;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'cleaner alert read leaked (own %, office %)', own_count, cross_count;
  END IF;
END;
$$;

ROLLBACK;
