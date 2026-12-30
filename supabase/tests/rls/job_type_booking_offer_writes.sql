-- Job type and booking offer write RLS. Viewers, field employees, inactive
-- members, and other workspaces cannot insert, update, or delete. Owners and
-- admins of the same workspace can. Reads stay open to every active member.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/job_type_booking_offer_writes.sql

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

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  employee_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  inactive_id uuid := gen_random_uuid();
  other_owner_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  template_a uuid;
  template_b uuid;
  offer_a uuid;
  offer_b uuid;
  own_count integer;
  cross_count integer;
  changed integer;
  grant_id uuid;
BEGIN
  IF to_regclass('public.tenant_service_templates') IS NULL
     OR to_regclass('public.tenant_instant_booking_offers') IS NULL THEN
    RAISE EXCEPTION 'job type or booking offer table is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tenant_service_templates'
      AND policyname = 'tenant_service_templates_member_read'
      AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_service_templates_member_read is missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tenant_service_templates'
      AND policyname = 'tenant_service_templates_member_write'
  ) THEN
    RAISE EXCEPTION 'tenant_service_templates_member_write is still present';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tenant_instant_booking_offers'
      AND policyname = 'tenant_instant_booking_offers_member_read'
      AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_instant_booking_offers_member_read is missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tenant_instant_booking_offers'
      AND policyname = 'tenant_instant_booking_offers_member_all'
  ) THEN
    RAISE EXCEPTION 'tenant_instant_booking_offers_member_all is still present';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_service_templates TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_instant_booking_offers TO authenticated;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-jto-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-jto-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-jto-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-jto-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(inactive_id, 'rls-jto-inactive-' || inactive_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_owner_id, 'rls-jto-other-' || other_owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-jto-staff-' || staff_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsjtoa' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Job Type A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsjtob' || substr(replace(owner_id::text, '-', ''), 13, 12), 'RLS Job Type B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_a, inactive_id, 'employee', false),
    (tenant_b, other_owner_id, 'owner', true);

  INSERT INTO public.tenant_service_templates (tenant_id, kind, name, service_label)
  VALUES (tenant_a, 'service_line', 'Standard clean', 'Standard clean')
  RETURNING id INTO template_a;
  INSERT INTO public.tenant_service_templates (tenant_id, kind, name, service_label)
  VALUES (tenant_b, 'service_line', 'Other clean', 'Other clean')
  RETURNING id INTO template_b;

  INSERT INTO public.tenant_instant_booking_offers (tenant_id, name)
  VALUES (tenant_a, 'Standard visit')
  RETURNING id INTO offer_a;
  INSERT INTO public.tenant_instant_booking_offers (tenant_id, name)
  VALUES (tenant_b, 'Other visit')
  RETURNING id INTO offer_b;

  EXECUTE 'SET LOCAL ROLE authenticated';

  PERFORM pg_temp.act_as(employee_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_service_templates WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_service_templates WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee job type read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee booking offer read leaked (own %, other %)', own_count, cross_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
    VALUES (tenant_a, 'service_line', 'Employee type');
    RAISE EXCEPTION 'employee insert of a job type should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_instant_booking_offers (tenant_id, name)
    VALUES (tenant_a, 'Employee offer');
    RAISE EXCEPTION 'employee insert of a booking offer should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.tenant_service_templates SET name = 'Hacked' WHERE id = template_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'employee update changed % job types', changed;
  END IF;
  UPDATE public.tenant_instant_booking_offers SET name = 'Hacked' WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'employee update changed % booking offers', changed;
  END IF;
  DELETE FROM public.tenant_service_templates WHERE id = template_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'employee delete removed % job types', changed;
  END IF;
  DELETE FROM public.tenant_instant_booking_offers WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'employee delete removed % booking offers', changed;
  END IF;

  PERFORM pg_temp.act_as(viewer_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_service_templates WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_service_templates WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer job type read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer booking offer read leaked (own %, other %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
    VALUES (tenant_a, 'addon', 'Viewer addon');
    RAISE EXCEPTION 'viewer insert of a job type should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_instant_booking_offers (tenant_id, name)
    VALUES (tenant_a, 'Viewer offer');
    RAISE EXCEPTION 'viewer insert of a booking offer should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.tenant_service_templates SET name = 'Viewer hack' WHERE id = template_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'viewer update changed % job types', changed;
  END IF;
  UPDATE public.tenant_instant_booking_offers SET is_active = false WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'viewer update changed % booking offers', changed;
  END IF;
  DELETE FROM public.tenant_service_templates WHERE id = template_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'viewer delete removed % job types', changed;
  END IF;
  DELETE FROM public.tenant_instant_booking_offers WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'viewer delete removed % booking offers', changed;
  END IF;

  PERFORM pg_temp.act_as(inactive_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_service_templates WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'inactive member read % job types', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'inactive member read % booking offers', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
    VALUES (tenant_a, 'service_line', 'Inactive type');
    RAISE EXCEPTION 'inactive member insert of a job type should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM pg_temp.act_as(other_owner_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_service_templates WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace owner read tenant A catalog (types %, offers %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
    VALUES (tenant_a, 'service_line', 'Stolen type');
    RAISE EXCEPTION 'other workspace owner insert of a job type should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_instant_booking_offers (tenant_id, name)
    VALUES (tenant_a, 'Stolen offer');
    RAISE EXCEPTION 'other workspace owner insert of a booking offer should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.tenant_service_templates SET name = 'Stolen' WHERE id = template_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'other workspace owner update changed % job types', changed;
  END IF;
  DELETE FROM public.tenant_instant_booking_offers WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'other workspace owner delete removed % booking offers', changed;
  END IF;

  PERFORM pg_temp.act_as(owner_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_service_templates WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_service_templates WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner job type read leaked (own %, other %)', own_count, cross_count;
  END IF;
  INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
  VALUES (tenant_a, 'addon', 'Owner addon');
  UPDATE public.tenant_service_templates SET name = 'Owner renamed' WHERE id = template_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner update changed % job types', changed;
  END IF;
  INSERT INTO public.tenant_instant_booking_offers (tenant_id, name)
  VALUES (tenant_a, 'Owner offer');
  UPDATE public.tenant_instant_booking_offers SET name = 'Owner offer renamed' WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner update changed % booking offers', changed;
  END IF;
  BEGIN
    INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
    VALUES (tenant_b, 'service_line', 'Cross type');
    RAISE EXCEPTION 'owner insert into another workspace should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM pg_temp.act_as(admin_id, 'employee');
  INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
  VALUES (tenant_a, 'scope_template', 'Admin scope');
  UPDATE public.tenant_instant_booking_offers SET duration_minutes = 90 WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin update changed % booking offers', changed;
  END IF;
  DELETE FROM public.tenant_service_templates
  WHERE tenant_id = tenant_a AND name = 'Owner addon';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin delete removed % job types', changed;
  END IF;
  DELETE FROM public.tenant_instant_booking_offers
  WHERE tenant_id = tenant_a AND name = 'Owner offer';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin delete removed % booking offers', changed;
  END IF;

  PERFORM pg_temp.act_as(staff_id, 'admin');
  SELECT count(*) INTO own_count FROM public.tenant_service_templates WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'platform admin without a support session read % job types', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
    VALUES (tenant_a, 'service_line', 'Staff type');
    RAISE EXCEPTION 'platform admin without a support session inserted a job type';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  RESET ROLE;
  INSERT INTO public.tenant_support_access_grants (
    tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
  ) VALUES (
    tenant_a, owner_id, 240, now(), now() + interval '4 hours'
  ) RETURNING id INTO grant_id;
  INSERT INTO public.masquerade_sessions (
    admin_user_id, target_tenant_id, started_at, consent_grant_id
  ) VALUES (
    staff_id, tenant_a, now(), grant_id
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.act_as(staff_id, 'admin');
  SELECT count(*) INTO own_count FROM public.tenant_service_templates WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_service_templates WHERE tenant_id = tenant_b;
  IF own_count < 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'support session job type read leaked (session %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_instant_booking_offers WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'support session booking offer read leaked (session %, other %)', own_count, cross_count;
  END IF;
  INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
  VALUES (tenant_a, 'service_line', 'Support type');
  UPDATE public.tenant_instant_booking_offers SET name = 'Support offer' WHERE id = offer_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'support session update changed % booking offers', changed;
  END IF;

  RESET ROLE;
  EXECUTE 'SET LOCAL ROLE service_role';
  INSERT INTO public.tenant_service_templates (tenant_id, kind, name)
  VALUES (tenant_a, 'service_line', 'Service role type');
  INSERT INTO public.tenant_instant_booking_offers (tenant_id, name)
  VALUES (tenant_b, 'Service role offer');
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_service_templates
    WHERE tenant_id = tenant_a AND name = 'Service role type'
  ) THEN
    RAISE EXCEPTION 'service role could not insert a job type';
  END IF;

  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_service_templates WHERE id = template_a AND name = 'Owner renamed'
  ) THEN
    RAISE EXCEPTION 'owner job type rename did not persist';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_service_templates WHERE id = template_b AND name <> 'Other clean'
  ) THEN
    RAISE EXCEPTION 'tenant B job type was changed';
  END IF;
  IF offer_b IS NULL THEN
    RAISE EXCEPTION 'booking offer fixture was incomplete';
  END IF;
END;
$$;

ROLLBACK;
