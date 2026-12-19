-- Quality event RLS. An owner reads their workspace only.
-- An employee reads a complaint on a visit they are assigned to, and a
-- complaint on another visit at a property they work. They do not read a
-- different property, another workspace, or write. A viewer reads none.
-- Authenticated cannot insert, update, or delete. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/visit_quality_events.sql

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
  cleaner_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  customer_a uuid;
  customer_b uuid;
  property_home uuid;
  property_west uuid;
  property_b uuid;
  visit_home uuid;
  visit_home_other uuid;
  visit_west uuid;
  visit_b uuid;
  own_count integer;
  cross_count integer;
  auth_write boolean;
BEGIN
  IF to_regclass('public.tenant_visit_quality_events') IS NULL THEN
    RAISE EXCEPTION 'quality event table is missing';
  END IF;
  IF to_regprocedure('public.can_read_visit_quality_event(uuid, uuid)') IS NULL THEN
    RAISE EXCEPTION 'quality event read function is missing';
  END IF;
  GRANT USAGE ON SCHEMA public TO authenticated;
  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-quality-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(cleaner_id, 'rls-quality-cleaner-' || cleaner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-quality-viewer-' || viewer_id || '@example.test');

  INSERT INTO public.user_profiles (user_id, app_role, display_name)
  VALUES
    (owner_id, 'employee', 'RLS Quality Owner'),
    (cleaner_id, 'employee', 'RLS Quality Cleaner'),
    (viewer_id, 'employee', 'RLS Quality Viewer');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqualitya' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Quality A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqualityb' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Quality B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, cleaner_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-quality-a-' || tenant_a || '@example.test', 'RLS Quality A')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;

  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_a, customer_a, 'residential', '1 Quality Street', 'Asheville', 'NC', '28801', true
  ) RETURNING id INTO property_home;
  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_a, customer_a, 'residential', '2 Quality Street', 'Asheville', 'NC', '28801', false
  ) RETURNING id INTO property_west;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, property_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, customer_a, property_home, 'Assigned visit', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_home;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, property_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, customer_a, property_home, 'Same property', now() + interval '1 day', now() + interval '1 day 1 hour', 'scheduled'
  ) RETURNING id INTO visit_home_other;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, property_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, customer_a, property_west, 'Other property', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_west;

  INSERT INTO public.tenant_scheduled_visit_assignees (visit_id, user_id)
  VALUES (visit_home, cleaner_id);

  INSERT INTO public.tenant_visit_quality_events (tenant_id, visit_id, customer_id, kind, note)
  VALUES
    (tenant_a, visit_home, customer_a, 'complaint', 'Assigned'),
    (tenant_a, visit_home_other, customer_a, 'complaint', 'Same property'),
    (tenant_a, visit_west, customer_a, 'reclean', 'Other property');

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-quality-b-' || tenant_b || '@example.test', 'RLS Quality B')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_a, 'active')
  RETURNING id INTO customer_b;
  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, property_kind, address_line1, city, state, postal_code, is_primary
  ) VALUES (
    tenant_b, customer_b, 'residential', '9 Other Street', 'Charlotte', 'NC', '28202', true
  ) RETURNING id INTO property_b;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, property_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_b, customer_b, property_b, 'Other tenant', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_b;
  INSERT INTO public.tenant_visit_quality_events (tenant_id, visit_id, customer_id, kind, note)
  VALUES (tenant_b, visit_b, customer_b, 'reclean', 'Other tenant');

  SELECT has_table_privilege('authenticated', 'public.tenant_visit_quality_events', 'INSERT') INTO auth_write;
  IF auth_write THEN
    RAISE EXCEPTION 'authenticated must not insert quality events';
  END IF;
  SELECT has_table_privilege('authenticated', 'public.tenant_visit_quality_events', 'UPDATE') INTO auth_write;
  IF auth_write THEN
    RAISE EXCEPTION 'authenticated must not update quality events';
  END IF;
  SELECT has_table_privilege('authenticated', 'public.tenant_visit_quality_events', 'DELETE') INTO auth_write;
  IF auth_write THEN
    RAISE EXCEPTION 'authenticated must not delete quality events';
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);
  SELECT count(*) INTO own_count FROM public.tenant_visit_quality_events WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_quality_events WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 3 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'quality read leaked (own %, other %)', own_count, cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', cleaner_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cleaner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);
  SELECT count(*) INTO own_count
  FROM public.tenant_visit_quality_events
  WHERE visit_id IN (visit_home, visit_home_other);
  SELECT count(*) INTO cross_count
  FROM public.tenant_visit_quality_events
  WHERE visit_id = visit_west OR tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee quality read (same property %, unrelated %)', own_count, cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', viewer_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);
  SELECT count(*) INTO own_count FROM public.tenant_visit_quality_events;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer read quality events (%)', own_count;
  END IF;
END;
$$;

ROLLBACK;
