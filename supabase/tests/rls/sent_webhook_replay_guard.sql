-- sent_webhook_events is service-role only. RLS is forced and there is no policy.
-- claim_sent_webhook inserts once. A second call is a conflict.
-- provider_message_id is unique when it is not null, including across tenants.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/sent_webhook_replay_guard.sql

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  fn text := 'public.claim_sent_webhook(text)';
  anon_exec boolean;
  auth_exec boolean;
  public_exec boolean;
  service_exec boolean;
  definer boolean;
  config text[];
  rls_on boolean;
  rls_forced boolean;
  policy_count integer;
  anon_select boolean;
  auth_select boolean;
  auth_insert boolean;
  service_select boolean;
  service_insert boolean;
  service_update boolean;
  service_delete boolean;
  public_grants integer;
  index_def text;
  index_unique boolean;
  tenant_a uuid;
  tenant_b uuid;
  first_claim boolean;
  second_claim boolean;
  blank_claim boolean;
  stored_at timestamptz;
BEGIN
  IF to_regprocedure(fn) IS NULL THEN
    RAISE EXCEPTION 'claim_sent_webhook is missing';
  END IF;

  IF to_regclass('public.sent_webhook_events') IS NULL THEN
    RAISE EXCEPTION 'sent_webhook_events is missing';
  END IF;

  SELECT p.prosecdef, p.proconfig
    INTO definer, config
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'claim_sent_webhook'
    AND pg_get_function_identity_arguments(p.oid) IN ('text', 'p_webhook_id text');

  IF definer IS DISTINCT FROM true OR config::text NOT LIKE '%search_path=public%' THEN
    RAISE EXCEPTION 'claim_sent_webhook must be security definer with search_path=public (config %)', config;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'sent webhook RLS requires anon, authenticated, and service_role';
  END IF;

  SELECT has_function_privilege('anon', fn, 'execute') INTO anon_exec;
  SELECT has_function_privilege('authenticated', fn, 'execute') INTO auth_exec;
  SELECT has_function_privilege('public', fn, 'execute') INTO public_exec;
  SELECT has_function_privilege('service_role', fn, 'execute') INTO service_exec;

  IF anon_exec OR auth_exec OR public_exec OR NOT service_exec THEN
    RAISE EXCEPTION 'claim_sent_webhook grants are wrong (anon %, authenticated %, public %, service_role %)',
      anon_exec, auth_exec, public_exec, service_exec;
  END IF;

  SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO rls_on, rls_forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'sent_webhook_events';

  IF rls_on IS DISTINCT FROM true OR rls_forced IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'sent_webhook_events RLS must be enabled and forced (on %, forced %)', rls_on, rls_forced;
  END IF;

  SELECT count(*)
    INTO policy_count
  FROM pg_policy pol
  JOIN pg_class c ON c.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'sent_webhook_events';

  IF policy_count <> 0 THEN
    RAISE EXCEPTION 'sent_webhook_events must have no policies (found %)', policy_count;
  END IF;

  SELECT has_table_privilege('anon', 'public.sent_webhook_events', 'SELECT') INTO anon_select;
  SELECT has_table_privilege('authenticated', 'public.sent_webhook_events', 'SELECT') INTO auth_select;
  SELECT has_table_privilege('authenticated', 'public.sent_webhook_events', 'INSERT') INTO auth_insert;
  SELECT has_table_privilege('service_role', 'public.sent_webhook_events', 'SELECT') INTO service_select;
  SELECT has_table_privilege('service_role', 'public.sent_webhook_events', 'INSERT') INTO service_insert;
  SELECT has_table_privilege('service_role', 'public.sent_webhook_events', 'UPDATE') INTO service_update;
  SELECT has_table_privilege('service_role', 'public.sent_webhook_events', 'DELETE') INTO service_delete;

  IF anon_select OR auth_select OR auth_insert OR NOT service_select OR NOT service_insert
     OR service_update OR NOT service_delete THEN
    RAISE EXCEPTION 'sent_webhook_events grants are wrong (anon select %, authenticated select %, authenticated insert %, service select %, insert %, update %, delete %)',
      anon_select, auth_select, auth_insert, service_select, service_insert, service_update, service_delete;
  END IF;

  SELECT count(*)
    INTO public_grants
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public'
    AND table_name = 'sent_webhook_events'
    AND grantee IN ('anon', 'authenticated', 'PUBLIC');

  IF public_grants <> 0 THEN
    RAISE EXCEPTION 'anon, authenticated, or PUBLIC still has a table grant on sent_webhook_events';
  END IF;

  SELECT i.indisunique, pg_get_indexdef(i.indexrelid)
    INTO index_unique, index_def
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'tenant_sms_messages_provider_message_id_uidx';

  IF index_unique IS DISTINCT FROM true
     OR index_def IS NULL
     OR index_def NOT ILIKE '%unique%'
     OR index_def NOT ILIKE '%provider_message_id IS NOT NULL%' THEN
    RAISE EXCEPTION 'provider_message_id unique index is missing or not partial (def %)', index_def;
  END IF;

  SELECT public.claim_sent_webhook('wh_rls_sent_1') INTO first_claim;
  SELECT public.claim_sent_webhook('wh_rls_sent_1') INTO second_claim;
  SELECT public.claim_sent_webhook('   ') INTO blank_claim;

  IF first_claim IS DISTINCT FROM true OR second_claim IS DISTINCT FROM false OR blank_claim IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'claim_sent_webhook results were first %, second %, blank %',
      first_claim, second_claim, blank_claim;
  END IF;

  SELECT created_at
    INTO stored_at
  FROM public.sent_webhook_events
  WHERE webhook_id = 'wh_rls_sent_1';

  IF stored_at IS NULL THEN
    RAISE EXCEPTION 'claimed webhook id did not store created_at';
  END IF;

  IF EXISTS (SELECT 1 FROM public.sent_webhook_events WHERE btrim(webhook_id) = '') THEN
    RAISE EXCEPTION 'blank webhook id was stored';
  END IF;

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsenta' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), 'RLS sent A')
  RETURNING id INTO tenant_a;

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsentb' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), 'RLS sent B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_sms_messages (
    tenant_id, to_phone_e164, body_preview, purpose, provider_message_id
  ) VALUES (
    tenant_a, '+15555550100', 'preview', 'quote_sent', 'prov-shared-1'
  );

  BEGIN
    INSERT INTO public.tenant_sms_messages (
      tenant_id, to_phone_e164, body_preview, purpose, provider_message_id
    ) VALUES (
      tenant_b, '+15555550101', 'preview', 'quote_sent', 'prov-shared-1'
    );
    RAISE EXCEPTION 'duplicate provider_message_id was inserted';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
