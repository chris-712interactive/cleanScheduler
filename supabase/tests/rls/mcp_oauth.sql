-- MCP OAuth RLS. An owner reads their workspace grants only.
-- An employee, anon, and a platform-admin JWT with no membership read none.
-- Authenticated cannot read tokens or clients. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/mcp_oauth.sql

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
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  cleaner_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  client_row uuid;
  own_count integer;
  cross_count integer;
  forced boolean;
BEGIN
  IF to_regclass('public.mcp_oauth_grants') IS NULL THEN
    RAISE EXCEPTION 'mcp oauth tables are missing';
  END IF;

  SELECT c.relrowsecurity AND c.relforcerowsecurity INTO forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'mcp_oauth_grants';
  IF NOT forced THEN
    RAISE EXCEPTION 'mcp_oauth_grants must enable and force row level security';
  END IF;

  SELECT c.relrowsecurity AND c.relforcerowsecurity INTO forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'mcp_oauth_tokens';
  IF NOT forced THEN
    RAISE EXCEPTION 'mcp_oauth_tokens must enable and force row level security';
  END IF;

  IF has_table_privilege('anon', 'public.mcp_oauth_grants', 'SELECT')
    OR has_table_privilege('anon', 'public.mcp_oauth_tokens', 'SELECT')
    OR has_table_privilege('authenticated', 'public.mcp_oauth_tokens', 'SELECT')
    OR has_table_privilege('authenticated', 'public.mcp_oauth_clients', 'SELECT')
    OR has_table_privilege('authenticated', 'public.mcp_oauth_authorization_codes', 'SELECT')
    OR has_table_privilege('authenticated', 'public.mcp_oauth_grants', 'INSERT') THEN
    RAISE EXCEPTION 'mcp oauth grants are wider than select-for-office on grants';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_a, 'rls-mcp-owner-a-' || owner_a || '@example.test');
  PERFORM pg_temp.insert_auth_user(owner_b, 'rls-mcp-owner-b-' || owner_b || '@example.test');
  PERFORM pg_temp.insert_auth_user(cleaner_id, 'rls-mcp-cleaner-' || cleaner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-mcp-staff-' || staff_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsmcpa' || substr(replace(owner_a::text, '-', ''), 1, 12), 'RLS MCP A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsmcpb' || substr(replace(owner_b::text, '-', ''), 1, 12), 'RLS MCP B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_a, 'owner', true),
    (tenant_b, owner_b, 'owner', true),
    (tenant_a, cleaner_id, 'employee', true);

  INSERT INTO public.mcp_oauth_clients (
    client_id, client_name, redirect_uris, token_endpoint_auth_method
  ) VALUES (
    'mcp_rls_' || substr(replace(owner_a::text, '-', ''), 1, 20),
    'RLS inspector',
    ARRAY['https://example.test/callback'],
    'none'
  ) RETURNING id INTO client_row;

  IF to_regclass('public.mcp_write_requests') IS NULL THEN
    RAISE EXCEPTION 'mcp_write_requests is missing';
  END IF;

  SELECT c.relrowsecurity AND c.relforcerowsecurity INTO forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'mcp_write_requests';
  IF NOT forced THEN
    RAISE EXCEPTION 'mcp_write_requests must enable and force row level security';
  END IF;

  IF has_table_privilege('anon', 'public.mcp_write_requests', 'SELECT')
    OR has_table_privilege('authenticated', 'public.mcp_write_requests', 'SELECT')
    OR has_table_privilege('authenticated', 'public.mcp_write_requests', 'INSERT') THEN
    RAISE EXCEPTION 'mcp_write_requests is visible to anon or authenticated';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'mcp_write_requests_tool_check'
      AND pg_get_constraintdef(oid) LIKE '%create_invoice%'
      AND pg_get_constraintdef(oid) LIKE '%record_payment%'
      AND pg_get_constraintdef(oid) LIKE '%create_message%'
  ) THEN
    RAISE EXCEPTION 'mcp_write_requests tool check is missing invoice, payment, or message writes';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'mcp_oauth_scope_allowed'
      AND p.prosecdef = false
      AND p.proconfig IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM unnest(p.proconfig) AS cfg(value) WHERE cfg.value LIKE 'search_path=%'
      )
  ) THEN
    RAISE EXCEPTION 'mcp_oauth_scope_allowed must pin search_path and stay invoker rights';
  END IF;

  BEGIN
    INSERT INTO public.mcp_oauth_grants (client_row_id, user_id, tenant_id, scope, resource)
    VALUES (client_row, owner_a, tenant_a, 'mcp:write', 'https://example.test/api/mcp');
    RAISE EXCEPTION 'mcp:write alone was accepted';
  EXCEPTION
    WHEN check_violation THEN
      NULL;
  END;

  INSERT INTO public.mcp_oauth_grants (client_row_id, user_id, tenant_id, scope, resource)
  VALUES
    (client_row, owner_a, tenant_a, 'mcp:read', 'https://example.test/api/mcp'),
    (client_row, owner_b, tenant_b, 'mcp:read mcp:write', 'https://example.test/api/mcp');

  INSERT INTO public.mcp_oauth_tokens (grant_id, access_token_hash, access_expires_at)
  SELECT id, 'hash-' || id::text, now() + interval '1 hour'
  FROM public.mcp_oauth_grants;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', owner_a::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.mcp_oauth_grants WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.mcp_oauth_grants WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'mcp grant read leaked (own %, other %)', own_count, cross_count;
  END IF;

  BEGIN
    PERFORM 1 FROM public.mcp_oauth_tokens;
    RAISE EXCEPTION 'authenticated read mcp tokens';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    PERFORM 1 FROM public.mcp_write_requests;
    RAISE EXCEPTION 'authenticated read mcp write audit';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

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
  SELECT count(*) INTO own_count FROM public.mcp_oauth_grants;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee read mcp grants (% )', own_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', staff_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'super_admin')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.mcp_oauth_grants;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'platform admin without a membership read mcp grants (% )', own_count;
  END IF;
END;
$$;

ROLLBACK;
