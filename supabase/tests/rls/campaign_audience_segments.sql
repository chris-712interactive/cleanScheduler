-- Saved campaign audience RLS. Members of the workspace can read.
-- Owners and admins write. A member of another workspace reads nothing.
-- A campaign cannot point at another workspace's segment. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/campaign_audience_segments.sql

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
  tenant_a uuid;
  tenant_b uuid;
  segment_a uuid;
  segment_b uuid;
  campaign_a uuid;
  own_count integer;
  cross_count integer;
  updated_count integer;
BEGIN
  IF NOT (
    SELECT c.relrowsecurity AND c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'tenant_email_campaign_audience_segments'
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled and forced on campaign audience segments';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'tenant_email_campaign_audience_segments'
      AND grantee IN ('anon', 'public')
  ) THEN
    RAISE EXCEPTION 'anon or public can access campaign audience segments';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-aud-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-aud-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_id, 'rls-aud-other-' || other_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsauda' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Audience A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsaudb' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Audience B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_b, other_id, 'owner', true);

  INSERT INTO public.tenant_email_campaign_audience_segments (
    tenant_id, name, audience_preset
  ) VALUES (
    tenant_a, 'Rebooking 30-60', 'rebooking'
  ) RETURNING id INTO segment_a;

  INSERT INTO public.tenant_email_campaign_audience_segments (
    tenant_id, name, audience_preset
  ) VALUES (
    tenant_b, 'Other workspace', 'all_marketable'
  ) RETURNING id INTO segment_b;

  INSERT INTO public.tenant_email_campaigns (
    tenant_id, name, subject, template_key, audience_preset, audience_segment_id
  ) VALUES (
    tenant_a, 'Draft A', 'Hello', 'promo', 'rebooking', segment_a
  ) RETURNING id INTO campaign_a;

  BEGIN
    INSERT INTO public.tenant_email_campaigns (
      tenant_id, name, subject, template_key, audience_preset, audience_segment_id
    ) VALUES (
      tenant_a, 'Cross', 'Hello', 'promo', 'all_marketable', segment_b
    );
    RAISE EXCEPTION 'cross-tenant audience segment was attached';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%another workspace%' THEN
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
  SELECT count(*) INTO own_count
  FROM public.tenant_email_campaign_audience_segments
  WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee could not read the workspace audience (% )', own_count;
  END IF;
  SELECT count(*) INTO cross_count
  FROM public.tenant_email_campaign_audience_segments
  WHERE tenant_id = tenant_b;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee read another workspace audience';
  END IF;
  BEGIN
    INSERT INTO public.tenant_email_campaign_audience_segments (tenant_id, name, audience_preset)
    VALUES (tenant_a, 'Employee save', 'residential');
    RAISE EXCEPTION 'employee inserted a saved audience';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN check_violation THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  UPDATE public.tenant_email_campaign_audience_segments
  SET name = 'Rebooking window'
  WHERE id = segment_a;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner update changed % audiences', updated_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', other_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO cross_count
  FROM public.tenant_email_campaign_audience_segments
  WHERE id = segment_a;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace owner read the saved audience';
  END IF;
  UPDATE public.tenant_email_campaigns
  SET audience_segment_id = segment_b
  WHERE id = campaign_a;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace owner updated the campaign audience';
  END IF;
END;
$$;

ROLLBACK;
