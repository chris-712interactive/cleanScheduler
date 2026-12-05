-- Two-way SMS RLS. A member can read their own threads, messages, and opt-outs
-- and cannot read another tenant. Authenticated cannot insert or update.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/two_way_sms.sql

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
    WHERE n.nspname = 'auth'
      AND c.relname = 'users'
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attnotnull
      AND NOT a.atthasdef
      AND a.attidentity = ''
      AND a.attgenerated = ''
  LOOP
    cols := array_append(cols, quote_ident(col));
    IF col = 'id' THEN
      vals := array_append(vals, quote_literal(p_id));
    ELSIF col = 'email' THEN
      vals := array_append(vals, quote_literal(p_email));
    ELSIF typ = 'uuid' THEN
      vals := array_append(vals, 'gen_random_uuid()');
    ELSIF typ = 'boolean' THEN
      vals := array_append(vals, 'false');
    ELSIF typ = 'jsonb' THEN
      vals := array_append(vals, quote_literal('{}') || '::jsonb');
    ELSIF typ LIKE 'timestamp%' THEN
      vals := array_append(vals, 'now()');
    ELSIF typ IN ('smallint', 'integer', 'bigint') THEN
      vals := array_append(vals, '0');
    ELSIF typ = 'text' OR typ LIKE 'character varying%' THEN
      vals := array_append(vals, quote_literal(''));
    ELSE
      RAISE EXCEPTION 'auth.users column % (%) has no test default', col, typ;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM unnest(cols) AS c(name) WHERE c.name = 'id') THEN
    cols := array_append(cols, 'id');
    vals := array_append(vals, quote_literal(p_id));
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'auth'
      AND table_name = 'users'
      AND column_name = 'email'
  ) AND NOT EXISTS (
    SELECT 1 FROM unnest(cols) AS c(name) WHERE c.name = 'email'
  ) THEN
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

DO $$
DECLARE
  member_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  conversation_a uuid;
  conversation_b uuid;
  own_count integer;
  cross_count integer;
  anon_select boolean;
  auth_insert boolean;
  service_insert boolean;
BEGIN
  IF to_regclass('public.tenant_sms_conversations') IS NULL
     OR to_regclass('public.tenant_sms_conversation_messages') IS NULL
     OR to_regclass('public.tenant_sms_opt_outs') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'two-way SMS tables or the authenticated role are missing';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;

  PERFORM pg_temp.insert_auth_user(member_id, 'rls-sms-' || member_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlssmsa' || substr(replace(member_id::text, '-', ''), 1, 12), 'RLS SMS A')
  RETURNING id INTO tenant_a;

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlssmsb' || substr(replace(member_id::text, '-', ''), 1, 12), 'RLS SMS B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES (tenant_a, member_id, 'owner', true);

  UPDATE public.tenant_operational_settings
  SET sms_inbound_e164 = '+15555550110'
  WHERE tenant_id = tenant_a;

  UPDATE public.tenant_operational_settings
  SET sms_inbound_e164 = '+15555550111'
  WHERE tenant_id = tenant_b;

  BEGIN
    UPDATE public.tenant_operational_settings
    SET sms_inbound_e164 = '+15555550110'
    WHERE tenant_id = tenant_b;
    RAISE EXCEPTION 'two workspaces stored the same receiving number';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;

  INSERT INTO public.tenant_sms_conversations (
    tenant_id, contact_phone_e164, tenant_number_e164, unmatched, last_message_preview
  ) VALUES (
    tenant_a, '+15555550123', '+15555550110', false, 'Thursday'
  ) RETURNING id INTO conversation_a;

  INSERT INTO public.tenant_sms_conversations (
    tenant_id, contact_phone_e164, tenant_number_e164, unmatched, last_message_preview
  ) VALUES (
    tenant_b, '+15555550123', '+15555550111', true, 'Other workspace'
  ) RETURNING id INTO conversation_b;

  INSERT INTO public.tenant_sms_conversation_messages (
    tenant_id, conversation_id, direction, body, provider_message_id, channel, occurred_at
  ) VALUES (
    tenant_a, conversation_a, 'inbound', 'Can you come Thursday?', 'rls-sms-msg-a', 'sms', now()
  );

  INSERT INTO public.tenant_sms_conversation_messages (
    tenant_id, conversation_id, direction, body, provider_message_id, channel, occurred_at
  ) VALUES (
    tenant_b, conversation_b, 'inbound', 'Other workspace text', 'rls-sms-msg-b', 'sms', now()
  );

  INSERT INTO public.tenant_sms_opt_outs (tenant_id, phone_e164, opted_out, event_at, source)
  VALUES (tenant_a, '+15555550123', true, now(), 'inbound_keyword');

  INSERT INTO public.tenant_sms_opt_outs (tenant_id, phone_e164, opted_out, event_at, source)
  VALUES (tenant_b, '+15555550123', false, now(), 'contact_event');

  SELECT has_table_privilege('anon', 'public.tenant_sms_conversations', 'SELECT') INTO anon_select;
  SELECT has_table_privilege('authenticated', 'public.tenant_sms_conversations', 'INSERT') INTO auth_insert;
  SELECT has_table_privilege('service_role', 'public.tenant_sms_conversations', 'INSERT') INTO service_insert;
  IF anon_select OR auth_insert OR NOT service_insert THEN
    RAISE EXCEPTION 'two-way SMS grants are wrong (anon select %, authenticated insert %, service insert %)',
      anon_select, auth_insert, service_insert;
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', member_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', member_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee', 'tenant_role', 'owner')
    )::text,
    true
  );

  SELECT count(*) INTO own_count FROM public.tenant_sms_conversations WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_sms_conversations WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'conversation read leaked (own %, other %)', own_count, cross_count;
  END IF;

  SELECT count(*) INTO own_count
  FROM public.tenant_sms_conversation_messages
  WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count
  FROM public.tenant_sms_conversation_messages
  WHERE body = 'Other workspace text';
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'message read leaked (own %, other %)', own_count, cross_count;
  END IF;

  SELECT count(*) INTO own_count FROM public.tenant_sms_opt_outs WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_sms_opt_outs WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'opt-out read leaked (own %, other %)', own_count, cross_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_sms_conversations (
      tenant_id, contact_phone_e164, tenant_number_e164
    ) VALUES (
      tenant_a, '+15555550198', '+15555550110'
    );
    RAISE EXCEPTION 'authenticated insert should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    UPDATE public.tenant_sms_opt_outs SET opted_out = false WHERE tenant_id = tenant_a;
    RAISE EXCEPTION 'authenticated update should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
