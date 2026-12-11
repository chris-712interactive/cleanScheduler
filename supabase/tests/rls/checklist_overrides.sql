-- Checklist override RLS. Owners and admins write. An active member reads a
-- row when they can see a visit for that customer or property. A member of
-- another workspace reads nothing. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/checklist_overrides.sql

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
  inactive_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  customer_a uuid;
  customer_c uuid;
  customer_b uuid;
  property_a uuid;
  property_a2 uuid;
  property_b uuid;
  visit_a uuid;
  own_count integer;
  cross_count integer;
  updated_count integer;
  mode_text text;
BEGIN
  IF to_regclass('public.tenant_checklist_overrides') IS NULL THEN
    RAISE EXCEPTION 'checklist override table is missing';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-checklist-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-checklist-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-checklist-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-checklist-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(inactive_id, 'rls-checklist-inactive-' || inactive_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscka' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Checklist A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsckb' || substr(replace(owner_id::text, '-', ''), 13, 12), 'RLS Checklist B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_a, inactive_id, 'employee', false);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-checklist-a-' || tenant_a || '@example.test', 'RLS Checklist A')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-checklist-c-' || tenant_a || '@example.test', 'RLS Checklist C')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_c;

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-checklist-b-' || tenant_b || '@example.test', 'RLS Checklist B')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_a, 'active')
  RETURNING id INTO customer_b;

  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_a, customer_a, 'residential', '1 Checklist Street', 'Asheville', 'NC', '28801', true
  ) RETURNING id INTO property_a;

  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_a, customer_a, 'residential', '2 Checklist Street', 'Asheville', 'NC', '28801', false
  ) RETURNING id INTO property_a2;

  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_b, customer_b, 'residential', '9 Other Street', 'Charlotte', 'NC', '28202', true
  ) RETURNING id INTO property_b;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, property_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, customer_a, property_a, 'Checklist visit', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_a;

  BEGIN
    INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, property_id, mode, items)
    VALUES (
      tenant_a,
      customer_a,
      property_a2,
      'add',
      (
        SELECT jsonb_agg(jsonb_build_object('id', 'ovr_' || g, 'label', 'Task ' || g))
        FROM generate_series(1, 21) AS g
      )
    );
    RAISE EXCEPTION 'checklist with 21 items was inserted';
  EXCEPTION
    WHEN check_violation THEN
      NULL;
  END;

  BEGIN
    INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, property_id, mode, items)
    VALUES (
      tenant_a,
      customer_a,
      property_a2,
      'add',
      '[{"id":"ovr_blank","label":" "}]'::jsonb
    );
    RAISE EXCEPTION 'blank checklist label was inserted';
  EXCEPTION
    WHEN check_violation THEN
      NULL;
  END;

  BEGIN
    INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, property_id, mode, items)
    VALUES (tenant_a, customer_a, property_a2, 'add', '["not-an-item"]'::jsonb);
    RAISE EXCEPTION 'non-object checklist item was inserted';
  EXCEPTION
    WHEN check_violation THEN
      NULL;
  END;

  INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, property_id, mode, items)
  VALUES
    (tenant_a, customer_a, null, 'add', '[{"id":"ovr_client","label":"Baseboards"}]'::jsonb),
    (tenant_a, customer_a, property_a, 'add', '[{"id":"ovr_property","label":"Cat"}]'::jsonb),
    (tenant_a, customer_a, property_a2, 'replace', '[{"id":"ovr_hidden","label":"Hidden property"}]'::jsonb),
    (tenant_a, customer_c, null, 'replace', '[{"id":"ovr_novisit","label":"No visit yet"}]'::jsonb),
    (tenant_b, customer_b, null, 'add', '[{"id":"ovr_other","label":"Other tenant"}]'::jsonb);

  BEGIN
    INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, property_id, mode, items)
    VALUES (tenant_a, customer_a, null, 'replace', '[]'::jsonb);
    RAISE EXCEPTION 'duplicate customer override was inserted';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;

  BEGIN
    INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, property_id, mode, items)
    VALUES (tenant_a, customer_c, property_a, 'add', '[]'::jsonb);
    RAISE EXCEPTION 'override property from another customer was inserted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%property must belong%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, mode, items)
    VALUES (tenant_a, customer_b, 'add', '[]'::jsonb);
    RAISE EXCEPTION 'override customer from another tenant was inserted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%customer must belong%' THEN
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

  SELECT count(*) INTO own_count FROM public.tenant_checklist_overrides WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_checklist_overrides WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee checklist read leaked (own %, other %)', own_count, cross_count;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_checklist_overrides WHERE customer_id = customer_c
  ) THEN
    RAISE EXCEPTION 'employee read a checklist for a customer with no visit';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_checklist_overrides WHERE property_id = property_a2
  ) THEN
    RAISE EXCEPTION 'employee read a property checklist with no visit at that property';
  END IF;

  BEGIN
    INSERT INTO public.tenant_checklist_overrides (tenant_id, customer_id, property_id, mode, items)
    VALUES (tenant_a, customer_a, property_a2, 'add', '[{"id":"ovr_emp","label":"Nope"}]'::jsonb);
    RAISE EXCEPTION 'employee insert should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    UPDATE public.tenant_checklist_overrides
    SET mode = 'replace'
    WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id IS NULL;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'employee update changed % checklist rows', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    DELETE FROM public.tenant_checklist_overrides
    WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id IS NULL;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'employee delete removed % checklist rows', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', viewer_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_checklist_overrides WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_checklist_overrides WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer checklist read leaked (own %, other %)', own_count, cross_count;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_checklist_overrides WHERE property_id = property_a2
  ) THEN
    RAISE EXCEPTION 'viewer read a property checklist with no visit at that property';
  END IF;

  BEGIN
    UPDATE public.tenant_checklist_overrides
    SET mode = 'replace'
    WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id IS NULL;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'viewer update changed % checklist rows', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', inactive_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', inactive_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_checklist_overrides;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'inactive member read % checklist rows', own_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee', 'tenant_role', 'owner'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_checklist_overrides WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_checklist_overrides WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 4 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner checklist read leaked (own %, other %)', own_count, cross_count;
  END IF;

  UPDATE public.tenant_checklist_overrides
  SET mode = 'replace'
  WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id IS NULL;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner update changed % checklist rows', updated_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', admin_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee', 'tenant_role', 'admin'))::text,
    true
  );
  UPDATE public.tenant_checklist_overrides
  SET mode = 'replace'
  WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id = property_a;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin update changed % checklist rows', updated_count;
  END IF;

  EXECUTE 'RESET ROLE';
  SELECT mode INTO mode_text
  FROM public.tenant_checklist_overrides
  WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id IS NULL;
  IF mode_text IS DISTINCT FROM 'replace' THEN
    RAISE EXCEPTION 'owner checklist update did not persist, mode %', mode_text;
  END IF;
  SELECT mode INTO mode_text
  FROM public.tenant_checklist_overrides
  WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id = property_a;
  IF mode_text IS DISTINCT FROM 'replace' THEN
    RAISE EXCEPTION 'admin checklist update did not persist, mode %', mode_text;
  END IF;

  DELETE FROM public.tenant_customer_properties WHERE id = property_a2;
  IF EXISTS (
    SELECT 1 FROM public.tenant_checklist_overrides WHERE property_id = property_a2
  ) THEN
    RAISE EXCEPTION 'deleting a property left its checklist override';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_checklist_overrides
    WHERE tenant_id = tenant_a AND customer_id = customer_a AND property_id IS NULL
  ) THEN
    RAISE EXCEPTION 'deleting a property removed the customer checklist';
  END IF;

  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    SELECT count(*) INTO own_count FROM public.tenant_checklist_overrides;
    IF own_count <> 0 THEN
      RAISE EXCEPTION 'anon read % checklist rows', own_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  EXECUTE 'RESET ROLE';

  IF visit_a IS NULL OR property_a2 IS NULL OR property_b IS NULL THEN
    RAISE EXCEPTION 'checklist fixture was incomplete';
  END IF;
END;
$$;

ROLLBACK;
