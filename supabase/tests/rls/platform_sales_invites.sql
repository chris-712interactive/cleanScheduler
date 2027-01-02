-- Platform sales invite RLS.
-- A platform admin can read invite metadata. Sales cannot. Authenticated
-- users cannot insert. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/platform_sales_invites.sql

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

SELECT pg_temp.insert_auth_user(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'invite.admin@example.test'
);
SELECT pg_temp.insert_auth_user(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  'invite.sales@example.test'
);
SELECT pg_temp.insert_auth_user(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  'invite.tenant@example.test'
);

INSERT INTO public.platform_sales_invites (
  id, email, email_normalized, display_name, token_hash, expires_at
) VALUES (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  'pending.sales@example.test',
  'pending.sales@example.test',
  'Pending Sales',
  repeat('a', 64),
  now() + interval '7 days'
);

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'admin');

DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.platform_sales_invites;
  IF n <> 1 THEN
    RAISE EXCEPTION 'platform admin should read pending sales invites, got %', n;
  END IF;
END;
$$;

DO $$
BEGIN
  PERFORM token_hash FROM public.platform_sales_invites;
  RAISE EXCEPTION 'authenticated must not select token_hash';
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END;
$$;

SELECT pg_temp.act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'sales');

DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.platform_sales_invites;
  IF n <> 0 THEN
    RAISE EXCEPTION 'sales should not read sales invites, got %', n;
  END IF;
END;
$$;

DO $$
BEGIN
  INSERT INTO public.platform_sales_invites (
    email, email_normalized, display_name, token_hash, expires_at
  ) VALUES (
    'blocked@example.test',
    'blocked@example.test',
    'Blocked',
    repeat('b', 64),
    now() + interval '1 day'
  );
  RAISE EXCEPTION 'authenticated insert should fail';
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END;
$$;

SELECT pg_temp.act_as('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', 'employee');

DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.platform_sales_invites;
  IF n <> 0 THEN
    RAISE EXCEPTION 'tenant users should not read sales invites, got %', n;
  END IF;
END;
$$;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.role', 'anon', true);
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);

DO $$
BEGIN
  PERFORM 1 FROM public.platform_sales_invites;
  RAISE EXCEPTION 'anon must not read sales invites';
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END;
$$;

ROLLBACK;
