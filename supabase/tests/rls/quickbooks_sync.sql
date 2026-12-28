-- QuickBooks sync RLS. Owners and admins read mappings, the sync log, and the
-- safe connection view. The view is security_invoker. Tokens are not on that
-- view, and authenticated cannot select token columns on the connection table
-- or the OAuth state table. Employees, viewers, anon, and other tenants read
-- nothing. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/quickbooks_sync.sql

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
  tenant_a uuid;
  tenant_b uuid;
  own_count integer;
  cross_count integer;
  taxable_code text;
  exempt_code text;
  link_id uuid := gen_random_uuid();
  local_id uuid := gen_random_uuid();
  view_options text[];
BEGIN
  IF to_regclass('public.tenant_quickbooks_connections') IS NULL THEN
    RAISE EXCEPTION 'quickbooks connection table is missing';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tenant_quickbooks_connections_safe'
      AND column_name IN ('access_token_ciphertext', 'refresh_token_ciphertext')
  ) THEN
    RAISE EXCEPTION 'safe QuickBooks view exposes tokens';
  END IF;

  SELECT c.reloptions INTO view_options
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'tenant_quickbooks_connections_safe';
  IF view_options IS NULL
    OR NOT ('security_invoker=true' = ANY (view_options)) THEN
    RAISE EXCEPTION 'safe QuickBooks view is not security_invoker (%)', view_options;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name = 'tenant_quickbooks_connections'
      AND grantee IN ('authenticated', 'anon', 'PUBLIC')
      AND privilege_type = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'authenticated, anon, or PUBLIC has table-level SELECT on QuickBooks connections';
  END IF;
  IF has_column_privilege(
    'authenticated',
    'public.tenant_quickbooks_connections',
    'access_token_ciphertext',
    'SELECT'
  ) OR has_column_privilege(
    'authenticated',
    'public.tenant_quickbooks_connections',
    'refresh_token_ciphertext',
    'SELECT'
  ) OR has_column_privilege(
    'anon',
    'public.tenant_quickbooks_connections',
    'access_token_ciphertext',
    'SELECT'
  ) OR has_column_privilege(
    'anon',
    'public.tenant_quickbooks_connections',
    'refresh_token_ciphertext',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'authenticated or anon can select QuickBooks token columns';
  END IF;
  IF NOT has_column_privilege(
    'authenticated',
    'public.tenant_quickbooks_connections',
    'realm_id',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'authenticated cannot select safe QuickBooks connection columns';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-qbo-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-qbo-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-qbo-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-qbo-viewer-' || viewer_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqba' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS QBO A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqbb' || substr(replace(owner_id::text, '-', ''), 13, 12), 'RLS QBO B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true);

  INSERT INTO public.tenant_quickbooks_connections (
    tenant_id, realm_id, environment, access_token_ciphertext, refresh_token_ciphertext,
    access_token_expires_at, connected_by_user_id
  ) VALUES (
    tenant_a, '12345', 'sandbox', 'ciphertext-access', 'ciphertext-refresh', now() + interval '1 hour', owner_id
  );
  INSERT INTO public.tenant_quickbooks_connections (
    tenant_id, realm_id, environment, access_token_ciphertext, refresh_token_ciphertext,
    access_token_expires_at, connected_by_user_id
  ) VALUES (
    tenant_b, '67890', 'sandbox', 'other-access', 'other-refresh', now() + interval '1 hour', owner_id
  );

  UPDATE public.tenant_quickbooks_connections
  SET taxable_tax_code_id = 'TAX',
      taxable_tax_code_name = 'Taxable',
      nontaxable_tax_code_id = 'NON',
      nontaxable_tax_code_name = 'Non-taxable'
  WHERE tenant_id = tenant_a;

  INSERT INTO public.tenant_quickbooks_record_links (
    id, tenant_id, local_type, local_id, qbo_type, external_key, status, local_total_cents
  ) VALUES (
    link_id, tenant_a, 'invoice', local_id, 'Invoice',
    'CSI' || substr(replace(local_id::text, '-', ''), 1, 17),
    'failed', 1500
  );
  INSERT INTO public.tenant_quickbooks_sync_log (
    tenant_id, link_id, local_type, local_id, action, outcome, error_message
  ) VALUES (
    tenant_a, link_id, 'invoice', local_id, 'create', 'failed', 'Sandbox fault'
  );

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );

  SELECT count(*) INTO own_count
  FROM public.tenant_quickbooks_connections_safe
  WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count
  FROM public.tenant_quickbooks_connections_safe
  WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner safe connection read (own %, other %)', own_count, cross_count;
  END IF;

  SELECT taxable_tax_code_id, nontaxable_tax_code_id
  INTO taxable_code, exempt_code
  FROM public.tenant_quickbooks_connections_safe
  WHERE tenant_id = tenant_a;
  IF taxable_code IS DISTINCT FROM 'TAX' OR exempt_code IS DISTINCT FROM 'NON' THEN
    RAISE EXCEPTION 'owner tax code read (taxable %, non-taxable %)', taxable_code, exempt_code;
  END IF;

  BEGIN
    PERFORM access_token_ciphertext FROM public.tenant_quickbooks_connections WHERE tenant_id = tenant_a;
    RAISE EXCEPTION 'owner selected QuickBooks tokens';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    PERFORM refresh_token_ciphertext FROM public.tenant_quickbooks_connections WHERE tenant_id = tenant_a;
    RAISE EXCEPTION 'owner selected QuickBooks refresh tokens';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    PERFORM state_hash FROM public.tenant_quickbooks_oauth_states LIMIT 1;
    RAISE EXCEPTION 'owner selected QuickBooks oauth state';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  SELECT count(*) INTO own_count
  FROM public.tenant_quickbooks_record_links
  WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'owner link read count %', own_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_quickbooks_record_links (
      tenant_id, local_type, local_id, qbo_type, external_key
    ) VALUES (
      tenant_a, 'customer', gen_random_uuid(), 'Customer', 'CSC' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 17)
    );
    RAISE EXCEPTION 'owner insert into QuickBooks links should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', admin_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_quickbooks_sync_log WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quickbooks_record_links WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'admin sync read leaked (log %, other links %)', own_count, cross_count;
  END IF;

  SELECT count(*) INTO own_count
  FROM public.tenant_quickbooks_connections_safe
  WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'admin safe connection read count %', own_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', employee_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', employee_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_quickbooks_record_links WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quickbooks_connections_safe WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee QuickBooks read leaked (links %, connection %)', own_count, cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', viewer_id::text, 'role', 'authenticated', 'app_metadata', json_build_object('app_role', 'employee'))::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_quickbooks_sync_log WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quickbooks_connections_safe WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer QuickBooks read leaked (log %, connection %)', own_count, cross_count;
  END IF;

  EXECUTE 'SET LOCAL ROLE anon';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  BEGIN
    SELECT count(*) INTO own_count FROM public.tenant_quickbooks_connections_safe;
    RAISE EXCEPTION 'anon selected the safe QuickBooks view (% rows)', own_count;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    PERFORM access_token_ciphertext FROM public.tenant_quickbooks_connections LIMIT 1;
    RAISE EXCEPTION 'anon selected QuickBooks tokens';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
