-- Saved card RLS. Office members and the owning customer can read. Owners and admins write.
-- A member of another workspace reads nothing. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/saved_payment_methods.sql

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
  other_id uuid := gen_random_uuid();
  customer_user uuid := gen_random_uuid();
  other_customer_user uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  cust_a uuid;
  cust_b uuid;
  card_a uuid;
  own_count integer;
  cross_count integer;
  updated_count integer;
  pm_a text;
  cus_a text;
BEGIN
  IF to_regclass('public.tenant_customer_payment_methods') IS NULL THEN
    RAISE EXCEPTION 'saved payment method table is missing';
  END IF;

  IF NOT (
    SELECT c.relrowsecurity AND c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'tenant_customer_payment_methods'
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled and forced on saved payment methods';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'tenant_customer_payment_methods'
      AND grantee IN ('anon', 'public')
  ) THEN
    RAISE EXCEPTION 'anon or public can access saved payment methods';
  END IF;

  IF NOT (
    SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=public']
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'customer_owns_saved_payment_method'
  ) THEN
    RAISE EXCEPTION 'customer_owns_saved_payment_method must be security definer with search_path=public';
  END IF;

  IF has_function_privilege('anon', 'public.customer_owns_saved_payment_method(uuid, uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.customer_owns_saved_payment_method(uuid, uuid)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'saved card helper execute grants are wrong';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-card-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-card-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_id, 'rls-card-other-' || other_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(customer_user, 'rls-card-customer-' || customer_user || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_customer_user, 'rls-card-other-customer-' || other_customer_user || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscarda' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Card A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscardb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Card B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_b, other_id, 'owner', true);

  INSERT INTO public.customer_identities (auth_user_id, email, full_name)
  VALUES
    (customer_user, 'rls-card-customer-' || customer_user || '@example.test', 'Pat Customer'),
    (other_customer_user, 'rls-card-other-customer-' || other_customer_user || '@example.test', 'Other Customer');

  INSERT INTO public.customers (tenant_id, customer_identity_id)
  SELECT tenant_a, id FROM public.customer_identities WHERE auth_user_id = customer_user
  RETURNING id INTO cust_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id)
  SELECT tenant_a, id FROM public.customer_identities WHERE auth_user_id = other_customer_user
  RETURNING id INTO cust_b;

  INSERT INTO public.customer_tenant_links (customer_identity_id, tenant_id, customer_id)
  SELECT ci.id, tenant_a, c.id
  FROM public.customer_identities ci
  JOIN public.customers c ON c.customer_identity_id = ci.id
  WHERE ci.auth_user_id IN (customer_user, other_customer_user);

  cus_a := 'cus_' || substr(replace(cust_a::text, '-', ''), 1, 20);
  pm_a := 'pm_' || substr(replace(cust_a::text, '-', ''), 1, 20);
  INSERT INTO public.tenant_customer_stripe_customers (tenant_id, customer_id, stripe_customer_id)
  VALUES (tenant_a, cust_a, cus_a);
  INSERT INTO public.tenant_customer_payment_methods (
    tenant_id, customer_id, stripe_payment_method_id, stripe_customer_id, brand, last4, exp_month, exp_year, is_default
  ) VALUES (
    tenant_a, cust_a, pm_a, cus_a, 'visa', '4242', 12, 2030, true
  ) RETURNING id INTO card_a;

  INSERT INTO public.tenant_customer_payment_methods (
    tenant_id, customer_id, stripe_payment_method_id, stripe_customer_id, brand, last4,
    method_type, bank_name, account_type, is_default
  ) VALUES (
    tenant_a, cust_a, 'pm_bank' || substr(replace(cust_a::text, '-', ''), 1, 16), cus_a, 'ach', '6789',
    'us_bank_account', 'Test Bank', 'checking', false
  );

  BEGIN
    INSERT INTO public.tenant_customer_payment_methods (
      tenant_id, customer_id, stripe_payment_method_id, stripe_customer_id, brand, last4, exp_month, exp_year
    ) VALUES (
      tenant_b, cust_a, 'pm_' || substr(replace(cust_b::text, '-', ''), 1, 20), cus_a, 'visa', '1111', 1, 2031
    );
    RAISE EXCEPTION 'cross-tenant card was inserted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%customer must belong%' AND SQLERRM NOT LIKE '%stripe customer must match%' THEN
        RAISE;
      END IF;
  END;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', employee_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', employee_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_customer_payment_methods WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee read % saved cards', own_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_customer_payment_methods WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'owner could not read the saved payment methods (% )', own_count;
  END IF;
  UPDATE public.tenant_customer_payment_methods SET exp_year = 2031 WHERE id = card_a;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner update changed % cards', updated_count;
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
  SELECT count(*) INTO cross_count FROM public.tenant_customer_payment_methods WHERE tenant_id = tenant_a;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace read % cards from forged user_metadata', cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', customer_user::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', customer_user::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'customer'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_customer_payment_methods AS saved WHERE saved.customer_id = cust_a;
  SELECT count(*) INTO cross_count FROM public.tenant_customer_payment_methods AS saved WHERE saved.customer_id = cust_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'customer payment method read leaked (own %, other %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_customer_payment_methods (
      tenant_id, customer_id, stripe_payment_method_id, stripe_customer_id, brand, last4, exp_month, exp_year
    ) VALUES (
      tenant_a, cust_a, 'pm_customerinsert', cus_a, 'visa', '2222', 2, 2032
    );
    RAISE EXCEPTION 'customer insert should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.tenant_customer_payment_methods SET last4 = '9999' WHERE id = card_a;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 0 THEN
    RAISE EXCEPTION 'customer update changed % cards', updated_count;
  END IF;

  RESET ROLE;
END;
$$;

ROLLBACK;
