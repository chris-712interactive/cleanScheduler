-- Consent, revoke, and support-audit visibility.
-- A live masquerade_sessions row is not enough: the session's grant must be
-- unrevoked and unexpired. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/masquerade_consent_audit.sql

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
  EXECUTE format(
    'insert into auth.users (%s) values (%s)',
    array_to_string(cols, ', '),
    array_to_string(vals, ', ')
  );
END;
$$;

CREATE FUNCTION pg_temp.as_user(p_id uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', p_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', p_role)
    )::text,
    true
  );
  PERFORM set_config(
    'request.jwt.claim',
    json_build_object(
      'sub', p_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', p_role)
    )::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
END;
$$;

DO $$
DECLARE
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  employee_a uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  tenant_c uuid;
  identity_a uuid;
  customer_a uuid;
  grant_a uuid;
  grant_b uuid;
  session_id uuid;
  seen integer;
  live boolean;
  session_ended timestamptz;
  grant_revoked timestamptz;
  revoke_payload jsonb;
BEGIN
  IF to_regclass('public.tenant_support_access_grants') IS NULL
     OR to_regclass('public.masquerade_session_actions') IS NULL
     OR to_regprocedure('public.grant_tenant_support_access(uuid, uuid, integer)') IS NULL
     OR to_regprocedure('public.revoke_tenant_support_access(uuid, uuid)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('authenticated', 'anon')) THEN
    RAISE EXCEPTION 'masquerade consent audit test is missing tables, functions, or roles';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'tenant_support_access_grants'
      AND c.relrowsecurity
      AND c.relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'masquerade_session_actions'
      AND c.relrowsecurity
      AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'support consent tables must enable and force row level security';
  END IF;

  IF has_table_privilege('anon', 'public.tenant_support_access_grants', 'SELECT')
     OR has_table_privilege('anon', 'public.masquerade_session_actions', 'SELECT')
     OR has_table_privilege('authenticated', 'public.tenant_support_access_grants', 'INSERT')
     OR has_function_privilege('authenticated', 'public.revoke_tenant_support_access(uuid, uuid)', 'execute')
     OR has_function_privilege('anon', 'public.grant_tenant_support_access(uuid, uuid, integer)', 'execute') THEN
    RAISE EXCEPTION 'support consent privileges are too wide';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_a, 'rls-consent-owner-a-' || owner_a || '@example.test');
  PERFORM pg_temp.insert_auth_user(owner_b, 'rls-consent-owner-b-' || owner_b || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_a, 'rls-consent-employee-' || employee_a || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-consent-staff-' || staff_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscon' || substr(replace(owner_a::text, '-', ''), 1, 12), 'RLS consent A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscon' || substr(replace(owner_b::text, '-', ''), 1, 12), 'RLS consent B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_a, 'owner', true),
    (tenant_b, owner_b, 'owner', true),
    (tenant_a, employee_a, 'employee', true);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-consent-customer-' || tenant_a || '@example.test', 'RLS Consent Customer')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;

  GRANT SELECT ON TABLE public.customers TO authenticated;

  INSERT INTO public.tenant_support_access_grants (
    tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
  ) VALUES (
    tenant_a, owner_a, 60, now(), now() + interval '1 hour'
  ) RETURNING id INTO grant_a;
  INSERT INTO public.tenant_support_access_grants (
    tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
  ) VALUES (
    tenant_b, owner_b, 1440, now(), now() + interval '24 hours'
  ) RETURNING id INTO grant_b;

  INSERT INTO public.masquerade_session_actions (
    tenant_id, actor_user_id, action, detail
  ) VALUES
    (tenant_a, owner_a, 'consent.grant', 'Support may enter for 1 hour.'),
    (tenant_b, owner_b, 'consent.grant', 'Support may enter for 24 hours.');

  INSERT INTO public.audit_log_entries (actor_user_id, action, target_tenant_id, payload)
  VALUES
    (staff_id, 'masquerade.start', tenant_a, '{"tenant_slug":"a"}'::jsonb),
    (staff_id, 'masquerade.start', tenant_b, '{"tenant_slug":"b"}'::jsonb),
    (staff_id, 'connect.velocity_blocked', tenant_a, '{}'::jsonb);

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlscon' || substr(replace(staff_id::text, '-', ''), 1, 12), 'RLS consent C')
  RETURNING id INTO tenant_c;

  BEGIN
    INSERT INTO public.tenant_support_access_grants (
      tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
    ) VALUES (
      tenant_c, owner_a, 60, now(), now() + interval '25 hours'
    );
    RAISE EXCEPTION 'a 25 hour grant was stored';
  EXCEPTION
    WHEN check_violation THEN
      NULL;
  END;

  BEGIN
    INSERT INTO public.tenant_support_access_grants (
      tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
    ) VALUES (
      tenant_a, owner_a, 60, now(), now() + interval '30 minutes'
    );
    RAISE EXCEPTION 'a second open grant was stored';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;

  PERFORM pg_temp.as_user(owner_a, 'employee');
  SELECT count(*) INTO seen FROM public.tenant_support_access_grants;
  IF seen <> 1 THEN
    RAISE EXCEPTION 'owner A saw % grants', seen;
  END IF;
  SELECT count(*) INTO seen FROM public.masquerade_session_actions;
  IF seen <> 1 THEN
    RAISE EXCEPTION 'owner A saw % session actions', seen;
  END IF;
  SELECT count(*) INTO seen
  FROM public.audit_log_entries
  WHERE action = 'masquerade.start';
  IF seen <> 1 THEN
    RAISE EXCEPTION 'owner A saw % masquerade audit rows', seen;
  END IF;
  SELECT count(*) INTO seen
  FROM public.audit_log_entries
  WHERE action = 'connect.velocity_blocked';
  IF seen <> 0 THEN
    RAISE EXCEPTION 'owner A saw a non-support audit row';
  END IF;
  BEGIN
    INSERT INTO public.tenant_support_access_grants (
      tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
    ) VALUES (
      tenant_a, owner_a, 60, now(), now() + interval '1 hour'
    );
    RAISE EXCEPTION 'owner inserted a grant through the table';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  RESET ROLE;

  PERFORM pg_temp.as_user(employee_a, 'employee');
  SELECT count(*) INTO seen FROM public.tenant_support_access_grants;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'employee saw % grants', seen;
  END IF;
  SELECT count(*) INTO seen FROM public.masquerade_session_actions;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'employee saw % session actions', seen;
  END IF;
  RESET ROLE;

  PERFORM pg_temp.as_user(owner_b, 'employee');
  SELECT count(*) INTO seen FROM public.tenant_support_access_grants WHERE tenant_id = tenant_a;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'owner B saw tenant A grants';
  END IF;
  SELECT count(*) INTO seen FROM public.audit_log_entries WHERE target_tenant_id = tenant_a;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'owner B saw tenant A audit rows';
  END IF;
  RESET ROLE;

  PERFORM pg_temp.as_user(staff_id, 'admin');
  SELECT count(*) INTO seen FROM public.tenant_support_access_grants;
  IF seen <> 2 THEN
    RAISE EXCEPTION 'platform admin saw % grants', seen;
  END IF;
  IF public.has_live_support_session(tenant_a) THEN
    RAISE EXCEPTION 'staff with no session was live';
  END IF;
  RESET ROLE;

  INSERT INTO public.masquerade_sessions (admin_user_id, target_tenant_id, started_at)
  VALUES (staff_id, tenant_a, now())
  RETURNING id INTO session_id;

  PERFORM pg_temp.as_user(staff_id, 'admin');
  IF public.has_live_support_session(tenant_a) THEN
    RAISE EXCEPTION 'a session without consent was live';
  END IF;
  SELECT count(*) INTO seen FROM public.customers WHERE id = customer_a;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'a session without consent saw the customer';
  END IF;
  RESET ROLE;

  UPDATE public.masquerade_sessions
  SET consent_grant_id = grant_a
  WHERE id = session_id;

  PERFORM pg_temp.as_user(staff_id, 'admin');
  IF NOT public.has_live_support_session(tenant_a) THEN
    RAISE EXCEPTION 'a consented session was not live';
  END IF;
  SELECT count(*) INTO seen FROM public.customers WHERE id = customer_a;
  IF seen <> 1 THEN
    RAISE EXCEPTION 'a consented session saw % customers', seen;
  END IF;
  RESET ROLE;

  UPDATE public.tenant_support_access_grants
  SET revoked_at = now(), revoked_by_user_id = owner_a
  WHERE id = grant_a;

  PERFORM pg_temp.as_user(staff_id, 'admin');
  IF public.has_live_support_session(tenant_a) THEN
    RAISE EXCEPTION 'a revoked grant still left the session live';
  END IF;
  SELECT count(*) INTO seen FROM public.customers WHERE id = customer_a;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'a revoked grant still showed the customer';
  END IF;
  RESET ROLE;

  UPDATE public.tenant_support_access_grants
  SET revoked_at = NULL,
      revoked_by_user_id = NULL,
      granted_at = now() - interval '2 hours',
      expires_at = now() - interval '1 minute'
  WHERE id = grant_a;

  PERFORM pg_temp.as_user(staff_id, 'admin');
  IF public.has_live_support_session(tenant_a) THEN
    RAISE EXCEPTION 'an expired grant still left the session live';
  END IF;
  RESET ROLE;

  UPDATE public.tenant_support_access_grants
  SET expires_at = now() + interval '1 hour'
  WHERE id = grant_a;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim', '', true);
  RESET ROLE;

  BEGIN
    PERFORM public.grant_tenant_support_access(tenant_a, employee_a, 60);
    RAISE EXCEPTION 'an employee granted consent';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%owner or admin%' THEN
        RAISE;
      END IF;
  END;

  revoke_payload := public.revoke_tenant_support_access(tenant_a, owner_a);
  SELECT s.ended_at INTO session_ended FROM public.masquerade_sessions s WHERE s.id = session_id;
  SELECT g.revoked_at INTO grant_revoked FROM public.tenant_support_access_grants g WHERE g.id = grant_a;
  IF session_ended IS NULL OR grant_revoked IS NULL THEN
    RAISE EXCEPTION 'revoke did not end the session (%) or the grant (%)', session_ended, grant_revoked;
  END IF;
  IF revoke_payload->'ended'->0->>'session_id' IS DISTINCT FROM session_id::text THEN
    RAISE EXCEPTION 'revoke payload missed the session: %', revoke_payload;
  END IF;

  PERFORM pg_temp.as_user(staff_id, 'admin');
  IF public.has_live_support_session(tenant_a) THEN
    RAISE EXCEPTION 'revoke left the session live';
  END IF;
  SELECT count(*) INTO seen FROM public.customers WHERE id = customer_a;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'revoke still showed the customer';
  END IF;
  RESET ROLE;

  PERFORM pg_temp.as_user(owner_a, 'employee');
  SELECT count(*) INTO seen
  FROM public.masquerade_session_actions
  WHERE action = 'session.revoke';
  IF seen <> 1 THEN
    RAISE EXCEPTION 'owner A saw % revoke actions', seen;
  END IF;
  SELECT count(*) INTO seen FROM public.masquerade_sessions WHERE target_tenant_id = tenant_b;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'owner A saw tenant B sessions';
  END IF;
  RESET ROLE;

  PERFORM pg_temp.as_user(owner_b, 'employee');
  SELECT count(*) INTO seen
  FROM public.masquerade_session_actions
  WHERE action = 'session.revoke';
  IF seen <> 0 THEN
    RAISE EXCEPTION 'owner B saw the revoke for tenant A';
  END IF;
  RESET ROLE;

  PERFORM pg_temp.as_user(owner_a, 'employee');
  BEGIN
    PERFORM public.revoke_tenant_support_access(tenant_a, owner_a);
    RAISE EXCEPTION 'authenticated executed revoke';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  RESET ROLE;

  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    PERFORM 1 FROM public.tenant_support_access_grants;
    RAISE EXCEPTION 'anon read support grants';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  RESET ROLE;
END $$;

ROLLBACK;
