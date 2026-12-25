-- auth_handoff_tokens and user_authenticator_sessions are service-role only.

DO $$
BEGIN
  IF to_regclass('public.auth_handoff_tokens') IS NULL THEN
    RAISE EXCEPTION 'auth_handoff_tokens is missing';
  END IF;
  IF to_regclass('public.user_authenticator_sessions') IS NULL THEN
    RAISE EXCEPTION 'user_authenticator_sessions is missing';
  END IF;

  IF has_table_privilege('anon', 'public.auth_handoff_tokens', 'SELECT')
    OR has_table_privilege('authenticated', 'public.auth_handoff_tokens', 'SELECT')
    OR has_table_privilege('authenticated', 'public.auth_handoff_tokens', 'INSERT') THEN
    RAISE EXCEPTION 'auth_handoff_tokens is visible to anon or authenticated';
  END IF;

  IF has_table_privilege('anon', 'public.user_authenticator_sessions', 'SELECT')
    OR has_table_privilege('authenticated', 'public.user_authenticator_sessions', 'SELECT')
    OR has_table_privilege('authenticated', 'public.user_authenticator_sessions', 'INSERT') THEN
    RAISE EXCEPTION 'user_authenticator_sessions is visible to anon or authenticated';
  END IF;
END $$;
