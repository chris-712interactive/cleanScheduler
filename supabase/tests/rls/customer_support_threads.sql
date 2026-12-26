-- Customer support thread reads under RLS.
-- An authenticated customer can SELECT their own thread and messages after
-- 0177 grants SELECT to authenticated. They cannot read another customer's
-- thread, including a customer of another tenant. Anon has no SELECT.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/customer_support_threads.sql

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
  customer_user uuid := gen_random_uuid();
  other_customer_user uuid := gen_random_uuid();
  stranger_user uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  cust_a uuid;
  cust_other uuid;
  cust_b uuid;
  thread_a uuid;
  thread_other uuid;
  thread_b uuid;
  own_count integer;
  cross_count integer;
  message_count integer;
  auth_select boolean;
  anon_select boolean;
BEGIN
  IF NOT has_table_privilege('authenticated', 'public.customer_support_threads', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated needs SELECT on customer_support_threads';
  END IF;
  SELECT has_table_privilege('authenticated', 'public.customer_support_messages', 'SELECT') INTO auth_select;
  IF NOT auth_select THEN
    RAISE EXCEPTION 'authenticated needs SELECT on customer_support_messages';
  END IF;
  SELECT has_table_privilege('anon', 'public.customer_support_threads', 'SELECT') INTO anon_select;
  IF anon_select THEN
    RAISE EXCEPTION 'anon must not read customer_support_threads';
  END IF;

  PERFORM pg_temp.insert_auth_user(customer_user, 'rls-thread-customer-' || customer_user || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_customer_user, 'rls-thread-other-' || other_customer_user || '@example.test');
  PERFORM pg_temp.insert_auth_user(stranger_user, 'rls-thread-stranger-' || stranger_user || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsthrda' || substr(replace(customer_user::text, '-', ''), 1, 12), 'RLS Thread A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsthrdb' || substr(replace(customer_user::text, '-', ''), 1, 12), 'RLS Thread B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.customer_identities (auth_user_id, email, full_name)
  VALUES
    (customer_user, 'rls-thread-customer-' || customer_user || '@example.test', 'Pat Customer'),
    (other_customer_user, 'rls-thread-other-' || other_customer_user || '@example.test', 'Other Customer'),
    (stranger_user, 'rls-thread-stranger-' || stranger_user || '@example.test', 'Stranger Customer');

  INSERT INTO public.customers (tenant_id, customer_identity_id)
  SELECT tenant_a, id FROM public.customer_identities WHERE auth_user_id = customer_user
  RETURNING id INTO cust_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id)
  SELECT tenant_a, id FROM public.customer_identities WHERE auth_user_id = other_customer_user
  RETURNING id INTO cust_other;
  INSERT INTO public.customers (tenant_id, customer_identity_id)
  SELECT tenant_b, id FROM public.customer_identities WHERE auth_user_id = stranger_user
  RETURNING id INTO cust_b;

  INSERT INTO public.customer_support_threads (tenant_id, customer_id, subject)
  VALUES (tenant_a, cust_a, 'Own thread')
  RETURNING id INTO thread_a;
  INSERT INTO public.customer_support_threads (tenant_id, customer_id, subject)
  VALUES (tenant_a, cust_other, 'Same tenant other customer')
  RETURNING id INTO thread_other;
  INSERT INTO public.customer_support_threads (tenant_id, customer_id, subject)
  VALUES (tenant_b, cust_b, 'Other tenant thread')
  RETURNING id INTO thread_b;

  INSERT INTO public.customer_support_messages (thread_id, body, is_from_customer)
  VALUES
    (thread_a, 'Hello from customer', true),
    (thread_other, 'Other customer note', true),
    (thread_b, 'Other tenant note', true);

  GRANT USAGE ON SCHEMA public TO authenticated;
  EXECUTE 'SET LOCAL ROLE authenticated';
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
    SELECT count(*) INTO own_count
    FROM public.customer_support_threads
    WHERE id = thread_a;

    SELECT count(*) INTO cross_count
    FROM public.customer_support_threads
    WHERE id IN (thread_other, thread_b);

    SELECT count(*) INTO message_count
    FROM public.customer_support_messages
    WHERE thread_id = thread_a;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'customer thread read raised 42501: %', SQLERRM;
  END;

  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'customer should see their own thread, saw %', own_count;
  END IF;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'customer should not see another customer thread, saw %', cross_count;
  END IF;
  IF message_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'customer should see their own thread message, saw %', message_count;
  END IF;
END;
$$;

ROLLBACK;
