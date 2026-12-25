-- auth_handoff_tokens and user_authenticator_sessions are service-role only.

DO $$
DECLARE
  handoff_rls boolean;
  marker_rls boolean;
BEGIN
  IF to_regclass('public.auth_handoff_tokens') IS NULL THEN
    RAISE EXCEPTION 'auth_handoff_tokens is missing';
  END IF;
  IF to_regclass('public.user_authenticator_sessions') IS NULL THEN
    RAISE EXCEPTION 'user_authenticator_sessions is missing';
  END IF;

  SELECT c.relrowsecurity INTO handoff_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'auth_handoff_tokens';
  IF handoff_rls IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'auth_handoff_tokens must enable row level security';
  END IF;

  SELECT c.relrowsecurity INTO marker_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'user_authenticator_sessions';
  IF marker_rls IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'user_authenticator_sessions must enable row level security';
  END IF;

  IF has_table_privilege('anon', 'public.auth_handoff_tokens', 'SELECT')
    OR has_table_privilege('anon', 'public.auth_handoff_tokens', 'INSERT')
    OR has_table_privilege('anon', 'public.auth_handoff_tokens', 'UPDATE')
    OR has_table_privilege('anon', 'public.auth_handoff_tokens', 'DELETE')
    OR has_table_privilege('authenticated', 'public.auth_handoff_tokens', 'SELECT')
    OR has_table_privilege('authenticated', 'public.auth_handoff_tokens', 'INSERT')
    OR has_table_privilege('authenticated', 'public.auth_handoff_tokens', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.auth_handoff_tokens', 'DELETE') THEN
    RAISE EXCEPTION 'auth_handoff_tokens is visible to anon or authenticated';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.auth_handoff_tokens', 'SELECT')
    OR NOT has_table_privilege('service_role', 'public.auth_handoff_tokens', 'INSERT')
    OR NOT has_table_privilege('service_role', 'public.auth_handoff_tokens', 'UPDATE')
    OR NOT has_table_privilege('service_role', 'public.auth_handoff_tokens', 'DELETE') THEN
    RAISE EXCEPTION 'service_role must operate on auth_handoff_tokens';
  END IF;

  IF has_table_privilege('anon', 'public.user_authenticator_sessions', 'SELECT')
    OR has_table_privilege('anon', 'public.user_authenticator_sessions', 'INSERT')
    OR has_table_privilege('anon', 'public.user_authenticator_sessions', 'UPDATE')
    OR has_table_privilege('anon', 'public.user_authenticator_sessions', 'DELETE')
    OR has_table_privilege('authenticated', 'public.user_authenticator_sessions', 'SELECT')
    OR has_table_privilege('authenticated', 'public.user_authenticator_sessions', 'INSERT')
    OR has_table_privilege('authenticated', 'public.user_authenticator_sessions', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.user_authenticator_sessions', 'DELETE') THEN
    RAISE EXCEPTION 'user_authenticator_sessions is visible to anon or authenticated';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.user_authenticator_sessions', 'SELECT')
    OR NOT has_table_privilege('service_role', 'public.user_authenticator_sessions', 'INSERT')
    OR NOT has_table_privilege('service_role', 'public.user_authenticator_sessions', 'UPDATE')
    OR NOT has_table_privilege('service_role', 'public.user_authenticator_sessions', 'DELETE') THEN
    RAISE EXCEPTION 'service_role must operate on user_authenticator_sessions';
  END IF;
END $$;
