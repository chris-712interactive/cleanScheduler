-- Cleaner pay RLS. Owners read and write their workspace. A cleaner reads only their pay profile.
-- Authenticated writes from a field employee fail. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/cleaner_pay.sql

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
  cleaner_id uuid := gen_random_uuid();
  other_cleaner_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  customer_a uuid;
  customer_b uuid;
  visit_a uuid;
  visit_b uuid;
  visit_assigned uuid;
  visit_other_tenant uuid;
  period_a uuid;
  own_count integer;
  cross_count integer;
  inserted boolean;
  office_def text;
BEGIN
  IF to_regclass('public.tenant_member_pay_profiles') IS NULL
    OR to_regclass('public.tenant_visit_tips') IS NULL
    OR to_regclass('public.tenant_pay_periods') IS NULL
  THEN
    RAISE EXCEPTION 'cleaner pay tables are missing';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-pay-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-pay-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(cleaner_id, 'rls-pay-cleaner-' || cleaner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_cleaner_id, 'rls-pay-other-' || other_cleaner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-pay-viewer-' || viewer_id || '@example.test');

  INSERT INTO public.user_profiles (user_id, app_role, display_name)
  VALUES
    (owner_id, 'employee', 'RLS Owner'),
    (cleaner_id, 'employee', 'RLS Cleaner');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlspaya' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Pay A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlspayb' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Pay B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, cleaner_id, 'employee', true),
    (tenant_a, other_cleaner_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true);

  INSERT INTO public.tenant_member_pay_profiles (tenant_id, user_id, pay_type, hourly_rate_cents)
  VALUES
    (tenant_a, cleaner_id, 'hourly', 2000),
    (tenant_a, other_cleaner_id, 'hourly', 1800),
    (tenant_b, owner_id, 'hourly', 1000);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-pay-a-' || tenant_a || '@example.test', 'RLS Pay A')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, customer_a, 'RLS visit', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_a;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, customer_a, 'RLS other visit', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_b;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_a, customer_a, 'RLS assigned visit', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_assigned;
  INSERT INTO public.tenant_scheduled_visit_assignees (visit_id, user_id)
  VALUES (visit_assigned, cleaner_id);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-pay-b-' || tenant_b || '@example.test', 'RLS Pay B')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_a, 'active')
  RETURNING id INTO customer_b;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status
  ) VALUES (
    tenant_b, customer_b, 'RLS other tenant', now(), now() + interval '1 hour', 'scheduled'
  ) RETURNING id INTO visit_other_tenant;

  INSERT INTO public.tenant_visit_tips (tenant_id, visit_id, amount_cents, source, collected_by)
  VALUES
    (tenant_a, visit_a, 500, 'completion', cleaner_id),
    (tenant_a, visit_b, 700, 'completion', other_cleaner_id),
    (tenant_a, visit_assigned, 900, 'completion', owner_id),
    (tenant_b, visit_other_tenant, 300, 'completion', owner_id);
  INSERT INTO public.tenant_pay_periods (tenant_id, period_start, period_end, status)
  VALUES (tenant_a, DATE '2026-06-01', DATE '2026-06-14', 'open')
  RETURNING id INTO period_a;
  INSERT INTO public.tenant_pay_periods (tenant_id, period_start, period_end, status)
  VALUES (tenant_b, DATE '2026-06-01', DATE '2026-06-14', 'open');

  SELECT pg_get_functiondef('public.is_tenant_office_member(uuid)'::regprocedure) INTO office_def;
  IF office_def NOT LIKE '%''owner'', ''admin''%'
    OR office_def LIKE '%''employee''%'
    OR office_def LIKE '%''viewer''%'
  THEN
    RAISE EXCEPTION 'is_tenant_office_member must be owner and admin only: %', office_def;
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);

  SELECT count(*) INTO own_count FROM public.tenant_member_pay_profiles WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_member_pay_profiles WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'pay profile read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_visit_tips WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_tips;
  IF own_count IS DISTINCT FROM 3 OR cross_count IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'tip read leaked (own %, visible %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_tips WHERE tenant_id = tenant_b;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner read another workspace tip (%)', cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_pay_periods WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_pay_periods WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'pay period read leaked (own %, other %)', own_count, cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', cleaner_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cleaner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);
  SELECT count(*) INTO own_count FROM public.tenant_member_pay_profiles WHERE user_id = cleaner_id;
  SELECT count(*) INTO cross_count FROM public.tenant_member_pay_profiles WHERE user_id = other_cleaner_id;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'cleaner pay profile read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_pay_periods;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'cleaner read pay periods (%)', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_visit_tips;
  SELECT count(*) INTO cross_count
  FROM public.tenant_visit_tips
  WHERE collected_by = other_cleaner_id OR tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'cleaner tip read leaked (visible %, other %)', own_count, cross_count;
  END IF;

  inserted := true;
  BEGIN
    INSERT INTO public.tenant_member_pay_profiles (tenant_id, user_id, pay_type)
    VALUES (tenant_a, owner_id, 'hourly');
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'cleaner must not write a pay profile';
  END IF;

  inserted := true;
  BEGIN
    INSERT INTO public.tenant_visit_tips (tenant_id, visit_id, amount_cents)
    VALUES (tenant_a, visit_a, 100);
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'cleaner must not write a tip';
  END IF;

  inserted := false;
  BEGIN
    UPDATE public.tenant_pay_periods SET status = 'approved' WHERE id = period_a;
    inserted := FOUND;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'cleaner must not approve a pay period';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', viewer_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);
  SELECT count(*) INTO own_count FROM public.tenant_member_pay_profiles;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_tips;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer read pay data (profiles %, tips %)', own_count, cross_count;
  END IF;
  IF public.is_tenant_office_member(tenant_a) THEN
    RAISE EXCEPTION 'viewer must not be an office member';
  END IF;
  inserted := true;
  BEGIN
    INSERT INTO public.tenant_member_pay_profiles (tenant_id, user_id, pay_type)
    VALUES (tenant_a, viewer_id, 'hourly');
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'viewer must not write a pay profile';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', admin_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);
  IF NOT public.is_tenant_office_member(tenant_a) THEN
    RAISE EXCEPTION 'admin must be an office member';
  END IF;
  UPDATE public.tenant_member_pay_profiles
  SET hourly_rate_cents = 2100
  WHERE tenant_id = tenant_a AND user_id = cleaner_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'admin could not update a pay profile';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text, true);
  IF NOT public.is_tenant_office_member(tenant_a) THEN
    RAISE EXCEPTION 'owner must be an office member';
  END IF;
  IF public.is_tenant_office_member(tenant_b) THEN
    RAISE EXCEPTION 'owner must not be an office member of another workspace';
  END IF;

  inserted := true;
  BEGIN
    INSERT INTO public.tenant_pay_periods (tenant_id, period_start, period_end, status)
    VALUES (tenant_a, DATE '2026-07-01', DATE '2026-07-14', 'paid');
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
      IF SQLERRM NOT LIKE '%approved before it is paid%' THEN
        RAISE;
      END IF;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'paid period was inserted without approval';
  END IF;

  UPDATE public.tenant_pay_periods
  SET status = 'approved', snapshot = '[{"userId":"locked","totalCents":1}]'::jsonb
  WHERE id = period_a;
  inserted := true;
  BEGIN
    UPDATE public.tenant_pay_periods
    SET snapshot = '[]'::jsonb
    WHERE id = period_a;
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
      IF SQLERRM NOT LIKE '%pay period is locked%' THEN
        RAISE;
      END IF;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'approved snapshot was editable';
  END IF;

  inserted := true;
  BEGIN
    UPDATE public.tenant_pay_periods SET status = 'open' WHERE id = period_a;
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
      IF SQLERRM NOT LIKE '%approved period can only be marked paid%' THEN
        RAISE;
      END IF;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'approved period was reopened';
  END IF;

  inserted := true;
  BEGIN
    DELETE FROM public.tenant_pay_periods WHERE id = period_a;
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
      IF SQLERRM NOT LIKE '%pay period is locked%' THEN
        RAISE;
      END IF;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'approved period was deleted';
  END IF;

  UPDATE public.tenant_pay_periods SET status = 'paid', paid_at = now() WHERE id = period_a;
  inserted := true;
  BEGIN
    UPDATE public.tenant_pay_periods SET status = 'approved' WHERE id = period_a;
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
      IF SQLERRM NOT LIKE '%paid period cannot change status%' THEN
        RAISE;
      END IF;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'paid period changed status';
  END IF;

  inserted := true;
  BEGIN
    DELETE FROM public.tenant_pay_periods WHERE id = period_a;
    inserted := true;
  EXCEPTION
    WHEN OTHERS THEN
      inserted := false;
      IF SQLERRM NOT LIKE '%pay period is locked%' THEN
        RAISE;
      END IF;
  END;
  IF inserted THEN
    RAISE EXCEPTION 'paid period was deleted';
  END IF;
END;
$$;

ROLLBACK;
