-- Saved crew RLS. Members of the workspace can read. Owners and admins write.
-- A member of another workspace reads nothing. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/saved_crews.sql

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
  other_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  membership_a uuid;
  membership_b uuid;
  crew_a uuid;
  own_count integer;
  cross_count integer;
  updated_count integer;
BEGIN
  IF to_regclass('public.tenant_crews') IS NULL OR to_regclass('public.tenant_crew_members') IS NULL THEN
    RAISE EXCEPTION 'saved crew tables are missing';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-crew-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-crew-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-crew-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-crew-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_id, 'rls-crew-other-' || other_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscrewa' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Crew A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscrewb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Crew B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_b, other_id, 'owner', true);

  SELECT id INTO membership_a
  FROM public.tenant_memberships
  WHERE tenant_id = tenant_a AND user_id = employee_id;
  SELECT id INTO membership_b
  FROM public.tenant_memberships
  WHERE tenant_id = tenant_b AND user_id = other_id;

  INSERT INTO public.tenant_crews (tenant_id, name, color)
  VALUES (tenant_a, 'Team A', 'teal')
  RETURNING id INTO crew_a;
  INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
  VALUES (crew_a, membership_a, tenant_a);

  BEGIN
    INSERT INTO public.tenant_crew_members (crew_id, membership_id, tenant_id)
    VALUES (crew_a, membership_b, tenant_a);
    RAISE EXCEPTION 'cross-tenant membership was inserted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%membership must belong%' THEN
        RAISE;
      END IF;
  END;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', employee_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', employee_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.tenant_crews WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_crews WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee crew read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_crew_members WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee crew member read failed (% )', own_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_crews (tenant_id, name) VALUES (tenant_a, 'Nope');
    RAISE EXCEPTION 'employee insert should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    UPDATE public.tenant_crews SET name = 'Changed' WHERE id = crew_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'employee update changed % crew rows', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', viewer_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_crews WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'viewer could not read the crew (% )', own_count;
  END IF;
  BEGIN
    DELETE FROM public.tenant_crew_members WHERE crew_id = crew_a;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 0 THEN
      RAISE EXCEPTION 'viewer delete removed % crew members', updated_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', other_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO cross_count FROM public.tenant_crews;
  SELECT count(*) INTO own_count FROM public.tenant_crew_members;
  IF cross_count IS DISTINCT FROM 0 OR own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace read saved crews (crews %, members %)', cross_count, own_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', admin_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  UPDATE public.tenant_crews SET color = 'amber' WHERE id = crew_a;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_crews WHERE id = crew_a AND color = 'amber'
  ) THEN
    RAISE EXCEPTION 'admin could not recolor the crew';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', owner_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  INSERT INTO public.tenant_crews (tenant_id, name, color)
  VALUES (tenant_a, 'Team B', 'green');
  IF (SELECT count(*) FROM public.tenant_crews WHERE tenant_id = tenant_a) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'owner could not create a crew';
  END IF;
  BEGIN
    INSERT INTO public.tenant_crews (tenant_id, name) VALUES (tenant_b, 'Stolen');
    RAISE EXCEPTION 'owner inserted a crew into another workspace';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
