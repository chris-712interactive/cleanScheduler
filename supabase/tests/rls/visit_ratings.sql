-- Visit rating RLS. Owners and admins read their workspace. An assigned cleaner
-- reads that visit. Viewers, other workspaces, and anon read none.
-- Authenticated cannot insert. Token rows are service role only. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/visit_ratings.sql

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
  visit_assigned uuid;
  visit_other uuid;
  own_count integer;
  cross_count integer;
  auth_insert boolean;
  anon_select boolean;
  token_select boolean;
BEGIN
  IF to_regclass('public.tenant_visit_ratings') IS NULL
    OR to_regclass('public.tenant_visit_rating_tokens') IS NULL THEN
    RAISE EXCEPTION 'visit rating tables are missing';
  END IF;
  GRANT USAGE ON SCHEMA public TO authenticated;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-rating-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(cleaner_id, 'rls-rating-cleaner-' || cleaner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-rating-viewer-' || viewer_id || '@example.test');

  INSERT INTO public.user_profiles (user_id, app_role, display_name)
  VALUES
    (owner_id, 'employee', 'RLS Rating Owner'),
    (cleaner_id, 'employee', 'RLS Rating Cleaner'),
    (viewer_id, 'employee', 'RLS Rating Viewer');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsratea' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Rating A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsrateb' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Rating B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, cleaner_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-rate-a-' || tenant_a || '@example.test', 'RLS Rating A')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status, visit_purpose
  ) VALUES (
    tenant_a, customer_a, 'Assigned visit', now(), now() + interval '1 hour', 'completed', 'service'
  ) RETURNING id INTO visit_assigned;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status, visit_purpose
  ) VALUES (
    tenant_a, customer_a, 'Other visit', now(), now() + interval '2 hours', 'completed', 'service'
  ) RETURNING id INTO visit_other;

  INSERT INTO public.tenant_scheduled_visit_assignees (visit_id, user_id)
  VALUES (visit_assigned, cleaner_id);

  INSERT INTO public.tenant_visit_ratings (tenant_id, visit_id, customer_id, rating, comment, source)
  VALUES
    (tenant_a, visit_assigned, customer_a, 5, 'Great', 'portal'),
    (tenant_a, visit_other, customer_a, 2, 'Missed a room', 'email');

  INSERT INTO public.tenant_visit_rating_tokens (
    tenant_id, visit_id, customer_id, token_hash, expires_at
  ) VALUES (
    tenant_a,
    visit_assigned,
    customer_a,
    repeat('ab', 32),
    now() + interval '30 days'
  );

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-rate-b-' || tenant_b || '@example.test', 'RLS Rating B')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_a, 'active')
  RETURNING id INTO customer_a;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status, visit_purpose
  ) VALUES (
    tenant_b, customer_a, 'Other tenant', now(), now() + interval '1 hour', 'completed', 'service'
  ) RETURNING id INTO visit_other;
  INSERT INTO public.tenant_visit_ratings (tenant_id, visit_id, customer_id, rating, source)
  VALUES (tenant_b, visit_other, customer_a, 4, 'email');

  SELECT has_table_privilege('authenticated', 'public.tenant_visit_ratings', 'INSERT') INTO auth_insert;
  IF auth_insert THEN
    RAISE EXCEPTION 'authenticated must not insert visit ratings';
  END IF;
  SELECT has_table_privilege('anon', 'public.tenant_visit_ratings', 'SELECT') INTO anon_select;
  IF anon_select THEN
    RAISE EXCEPTION 'anon must not read visit ratings';
  END IF;
  SELECT has_table_privilege('authenticated', 'public.tenant_visit_rating_tokens', 'SELECT') INTO token_select;
  IF token_select THEN
    RAISE EXCEPTION 'authenticated must not read rating tokens';
  END IF;
  SELECT has_table_privilege('anon', 'public.tenant_visit_rating_tokens', 'SELECT') INTO token_select;
  IF token_select THEN
    RAISE EXCEPTION 'anon must not read rating tokens';
  END IF;
  SELECT has_table_privilege('authenticated', 'public.tenant_visit_ratings', 'UPDATE') INTO auth_insert;
  IF auth_insert THEN
    RAISE EXCEPTION 'authenticated must not update visit ratings';
  END IF;
  SELECT has_table_privilege('authenticated', 'public.tenant_visit_ratings', 'DELETE') INTO auth_insert;
  IF auth_insert THEN
    RAISE EXCEPTION 'authenticated must not delete visit ratings';
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', owner_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_visit_ratings WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_ratings WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 2 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner rating read leaked (own %, other %)', own_count, cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', cleaner_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', cleaner_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_visit_ratings WHERE visit_id = visit_assigned;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_ratings WHERE tenant_id = tenant_a AND visit_id <> visit_assigned;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'cleaner rating read leaked (assigned %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO cross_count FROM public.tenant_visit_ratings WHERE tenant_id = tenant_b;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'cleaner read another workspace (%)', cross_count;
  END IF;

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
  SELECT count(*) INTO own_count FROM public.tenant_visit_ratings;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer read visit ratings (%)', own_count;
  END IF;

  BEGIN
    PERFORM count(*) FROM public.tenant_visit_rating_tokens;
    RAISE EXCEPTION 'authenticated read rating tokens';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
