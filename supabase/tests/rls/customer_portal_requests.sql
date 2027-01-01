-- Customer portal request RLS.
-- A customer reads and inserts only their own rows. They cannot read another
-- customer in the same workspace or a customer of another workspace. A
-- workspace member reads only that workspace. Authenticated users cannot
-- update or delete. Anon has no access. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/customer_portal_requests.sql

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
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  identity_other uuid;
  identity_b uuid;
  cust_a uuid;
  cust_other uuid;
  cust_b uuid;
  request_a uuid;
  request_other uuid;
  request_b uuid;
  property_a uuid;
  property_other uuid;
  visit_a uuid;
  visit_other uuid;
  thread_a uuid;
  thread_other uuid;
  updated_count integer;
  own_count integer;
  cross_count integer;
  insert_ok boolean := false;
  auth_update boolean;
  auth_delete boolean;
  anon_select boolean;
BEGIN
  IF to_regclass('public.customer_portal_requests') IS NULL THEN
    RAISE EXCEPTION 'customer_portal_requests table is missing';
  END IF;

  SELECT has_table_privilege('authenticated', 'public.customer_portal_requests', 'UPDATE') INTO auth_update;
  IF auth_update THEN
    RAISE EXCEPTION 'authenticated must not update customer_portal_requests';
  END IF;
  SELECT has_table_privilege('authenticated', 'public.customer_portal_requests', 'DELETE') INTO auth_delete;
  IF auth_delete THEN
    RAISE EXCEPTION 'authenticated must not delete customer_portal_requests';
  END IF;
  SELECT has_table_privilege('anon', 'public.customer_portal_requests', 'SELECT') INTO anon_select;
  IF anon_select THEN
    RAISE EXCEPTION 'anon must not read customer_portal_requests';
  END IF;

  PERFORM pg_temp.insert_auth_user(customer_user, 'rls-req-customer-' || customer_user || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_customer_user, 'rls-req-other-' || other_customer_user || '@example.test');
  PERFORM pg_temp.insert_auth_user(stranger_user, 'rls-req-stranger-' || stranger_user || '@example.test');
  PERFORM pg_temp.insert_auth_user(owner_a, 'rls-req-owner-a-' || owner_a || '@example.test');
  PERFORM pg_temp.insert_auth_user(owner_b, 'rls-req-owner-b-' || owner_b || '@example.test');

  INSERT INTO public.user_profiles (user_id, app_role, display_name)
  VALUES
    (owner_a, 'employee', 'RLS Request Owner A'),
    (owner_b, 'employee', 'RLS Request Owner B');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsreqa' || substr(replace(customer_user::text, '-', ''), 1, 12), 'RLS Request A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsreqb' || substr(replace(customer_user::text, '-', ''), 1, 12), 'RLS Request B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_a, 'owner', true),
    (tenant_b, owner_b, 'owner', true);

  INSERT INTO public.customer_identities (auth_user_id, email, full_name)
  VALUES
    (customer_user, 'rls-req-customer-' || customer_user || '@example.test', 'Pat Customer'),
    (other_customer_user, 'rls-req-other-' || other_customer_user || '@example.test', 'Other Customer'),
    (stranger_user, 'rls-req-stranger-' || stranger_user || '@example.test', 'Stranger Customer');

  SELECT id INTO identity_a FROM public.customer_identities WHERE auth_user_id = customer_user;
  SELECT id INTO identity_other FROM public.customer_identities WHERE auth_user_id = other_customer_user;
  SELECT id INTO identity_b FROM public.customer_identities WHERE auth_user_id = stranger_user;

  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO cust_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_other, 'active')
  RETURNING id INTO cust_other;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_b, 'active')
  RETURNING id INTO cust_b;

  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_a, cust_a, 'residential', '1 Own St', 'Asheville', 'NC', '28801', true
  ) RETURNING id INTO property_a;
  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_a, cust_other, 'residential', '2 Other St', 'Asheville', 'NC', '28801', true
  ) RETURNING id INTO property_other;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, cust_a, 'Own visit', now() + interval '1 day', now() + interval '1 day 1 hour', 'scheduled'
  ) RETURNING id INTO visit_a;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, cust_other, 'Other visit', now() + interval '1 day', now() + interval '1 day 1 hour', 'scheduled'
  ) RETURNING id INTO visit_other;
  INSERT INTO public.customer_support_threads (tenant_id, customer_id, subject)
  VALUES (tenant_a, cust_a, 'Own thread')
  RETURNING id INTO thread_a;
  INSERT INTO public.customer_support_threads (tenant_id, customer_id, subject)
  VALUES (tenant_a, cust_other, 'Other thread')
  RETURNING id INTO thread_other;

  INSERT INTO public.customer_portal_requests (tenant_id, customer_id, kind, details)
  VALUES (tenant_a, cust_a, 'cleaning', 'Own cleaning request')
  RETURNING id INTO request_a;
  INSERT INTO public.customer_portal_requests (tenant_id, customer_id, kind, details)
  VALUES (tenant_a, cust_other, 'profile_change', 'Other customer request')
  RETURNING id INTO request_other;
  INSERT INTO public.customer_portal_requests (tenant_id, customer_id, kind, details)
  VALUES (tenant_b, cust_b, 'cleaning', 'Other tenant request')
  RETURNING id INTO request_b;

  GRANT USAGE ON SCHEMA public TO authenticated;
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', customer_user::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', customer_user::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'customer')
    )::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.customer_portal_requests WHERE id = request_a;
  SELECT count(*) INTO cross_count
  FROM public.customer_portal_requests
  WHERE id IN (request_other, request_b);
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'customer should see their own request, saw %', own_count;
  END IF;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'customer should not see another customer request, saw %', cross_count;
  END IF;

  BEGIN
    INSERT INTO public.customer_portal_requests (tenant_id, customer_id, kind, details, status)
    VALUES (tenant_a, cust_a, 'cleaning', 'Customer insert', 'new');
    insert_ok := true;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'customer insert of own request raised 42501: %', SQLERRM;
    WHEN OTHERS THEN
      RAISE EXCEPTION 'customer insert of own request failed: %', SQLERRM;
  END;
  IF NOT insert_ok THEN
    RAISE EXCEPTION 'customer should insert their own request';
  END IF;

  BEGIN
    INSERT INTO public.customer_portal_requests (tenant_id, customer_id, kind, details, status)
    VALUES (tenant_a, cust_other, 'cleaning', 'Stolen insert', 'new');
    RAISE EXCEPTION 'customer must not insert a request for another customer';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN check_violation THEN
      NULL;
    WHEN raise_exception THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', owner_a::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.customer_portal_requests WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.customer_portal_requests WHERE tenant_id = tenant_b;
  IF own_count < 2 THEN
    RAISE EXCEPTION 'tenant owner should see workspace requests, saw %', own_count;
  END IF;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'tenant owner should not see another workspace request, saw %', cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', owner_b::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.customer_portal_requests WHERE tenant_id = tenant_b;
  SELECT count(*) INTO cross_count FROM public.customer_portal_requests WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'other tenant owner should see only their request, saw %', own_count;
  END IF;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other tenant owner should not see workspace A requests, saw %', cross_count;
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
    UPDATE public.customer_portal_requests SET status = 'handled' WHERE id = request_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'customer must not update a request';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    DELETE FROM public.customer_portal_requests WHERE id = request_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'customer must not delete a request';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  RESET ROLE;
  BEGIN
    INSERT INTO public.customer_portal_requests (tenant_id, customer_id, property_id, kind, details)
    VALUES (tenant_a, cust_a, property_other, 'cleaning', 'Wrong property');
    RAISE EXCEPTION 'property mismatch must fail';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%property must belong%' THEN
        RAISE;
      END IF;
  END;
  BEGIN
    INSERT INTO public.customer_portal_requests (tenant_id, customer_id, visit_id, kind, details)
    VALUES (tenant_a, cust_a, visit_other, 'cancel', 'Wrong visit');
    RAISE EXCEPTION 'visit mismatch must fail';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%visit must belong%' THEN
        RAISE;
      END IF;
  END;
  BEGIN
    INSERT INTO public.customer_portal_requests (tenant_id, customer_id, thread_id, kind, details)
    VALUES (tenant_a, cust_a, thread_other, 'cleaning', 'Wrong thread');
    RAISE EXCEPTION 'thread mismatch must fail';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%thread must belong%' THEN
        RAISE;
      END IF;
  END;
  BEGIN
    INSERT INTO public.customer_portal_requests (tenant_id, customer_id, kind, details)
    VALUES (tenant_b, cust_a, 'cleaning', 'Wrong tenant');
    RAISE EXCEPTION 'tenant mismatch must fail';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%customer must belong%' THEN
        RAISE;
      END IF;
  END;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, cust_a, 'Delete me', now() + interval '2 day', now() + interval '2 day 1 hour', 'scheduled'
  ) RETURNING id INTO visit_a;
  INSERT INTO public.customer_portal_requests (tenant_id, customer_id, visit_id, kind, details)
  VALUES (tenant_a, cust_a, visit_a, 'cancel', 'Cancel then delete visit');
  DELETE FROM public.tenant_scheduled_visits WHERE id = visit_a;

  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    INSERT INTO public.customer_portal_requests (tenant_id, customer_id, kind, details)
    VALUES (tenant_a, cust_a, 'cleaning', 'Anon insert');
    RAISE EXCEPTION 'anon must not insert customer_portal_requests';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
