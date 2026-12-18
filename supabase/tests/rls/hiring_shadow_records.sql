-- Hiring shadow RLS and tenant scope. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/hiring_shadow_records.sql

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
  lead_id uuid := gen_random_uuid();
  employee_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  customer_a uuid;
  property_a uuid;
  opening_a uuid;
  opening_office uuid;
  opening_b uuid;
  application_a uuid;
  application_b uuid;
  application_cross uuid;
  application_office uuid;
  slot_a uuid;
  slot_b uuid;
  slot_office uuid;
  visit_a uuid;
  visit_b uuid;
  shadow_a uuid;
  assignee_count integer;
  own_count integer;
  cross_count integer;
BEGIN
  IF to_regclass('public.tenant_hiring_shadows') IS NULL THEN
    RAISE EXCEPTION 'tenant_hiring_shadows is missing';
  END IF;

  IF NOT (
    SELECT c.relrowsecurity AND c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'tenant_hiring_shadows'
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled and forced on tenant_hiring_shadows';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'tenant_hiring_shadows'
      AND grantee IN ('anon', 'public', 'PUBLIC')
  ) THEN
    RAISE EXCEPTION 'anon or public can access hiring shadows';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.tenant_hiring_shadows', 'SELECT')
     OR has_table_privilege('authenticated', 'public.tenant_hiring_shadows', 'INSERT')
     OR has_table_privilege('authenticated', 'public.tenant_hiring_shadows', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.tenant_hiring_shadows', 'DELETE')
     OR has_table_privilege('anon', 'public.tenant_hiring_shadows', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.tenant_hiring_shadows', 'INSERT')
  THEN
    RAISE EXCEPTION 'hiring shadow grants are wrong';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'enforce_hiring_shadow_scope'
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public']
  ) THEN
    RAISE EXCEPTION 'hiring shadow trigger must be security definer with search_path=public';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.enforce_hiring_shadow_scope()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.enforce_hiring_shadow_scope()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.enforce_hiring_shadow_scope()', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'hiring shadow trigger execute grants are wrong';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tenant_hiring_shadows'
      AND policyname = 'tenant_hiring_shadows_member_read'
      AND qual LIKE '%can_read_hiring_desk%'
  ) THEN
    RAISE EXCEPTION 'hiring shadow read policy is missing';
  END IF;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-shadow-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(lead_id, 'rls-shadow-lead-' || lead_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-shadow-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-shadow-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_id, 'rls-shadow-other-' || other_id || '@example.test');

  INSERT INTO public.user_profiles (user_id, app_role, display_name)
  VALUES
    (owner_id, 'employee', 'Shadow Owner'),
    (lead_id, 'employee', 'Shadow Lead'),
    (employee_id, 'employee', 'Shadow Employee'),
    (viewer_id, 'employee', 'Shadow Viewer'),
    (other_id, 'employee', 'Shadow Other');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsshadowa' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Shadow A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsshadowb' || substr(replace(owner_id::text, '-', ''), 1, 10), 'RLS Shadow B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, lead_id, 'employee', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_b, other_id, 'owner', true);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-shadow-a-' || tenant_a || '@example.test', 'RLS Shadow Customer')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;
  INSERT INTO public.tenant_customer_properties (
    tenant_id, customer_id, address_line1, city, state, postal_code
  ) VALUES (
    tenant_a, customer_a, '418 Palm Bay Road', 'Palm Bay', 'FL', '32905'
  ) RETURNING id INTO property_a;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, property_id, title, starts_at, ends_at, status, visit_purpose
  ) VALUES (
    tenant_a, customer_a, property_a, 'Morning clean', now(), now() + interval '2 hours', 'scheduled', 'service'
  ) RETURNING id INTO visit_a;
  INSERT INTO public.tenant_scheduled_visit_assignees (visit_id, user_id)
  VALUES (visit_a, lead_id);

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-shadow-b-' || tenant_b || '@example.test', 'RLS Shadow Customer B')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_a, 'active')
  RETURNING id INTO customer_a;
  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at, status, visit_purpose
  ) VALUES (
    tenant_b, customer_a, 'Other tenant visit', now(), now() + interval '1 hour', 'scheduled', 'service'
  ) RETURNING id INTO visit_b;

  INSERT INTO public.tenant_hiring_openings (
    tenant_id, slug, title, kind, status, interview_kind, pay_text, schedule_text, area_text
  ) VALUES (
    tenant_a, 'shadow-cleaner', 'Cleaner', 'field', 'open', 'paid_shadow', '$18', 'Weekdays', 'Palm Bay'
  ) RETURNING id INTO opening_a;
  INSERT INTO public.tenant_hiring_openings (
    tenant_id, slug, title, kind, status, interview_kind, pay_text, schedule_text, area_text
  ) VALUES (
    tenant_a, 'office-admin', 'Admin', 'office', 'open', 'office', '$20', 'Weekdays', 'Palm Bay'
  ) RETURNING id INTO opening_office;
  INSERT INTO public.tenant_hiring_openings (
    tenant_id, slug, title, kind, status, interview_kind, pay_text, schedule_text, area_text
  ) VALUES (
    tenant_b, 'shadow-cleaner', 'Cleaner', 'field', 'open', 'paid_shadow', '$18', 'Weekdays', 'Other'
  ) RETURNING id INTO opening_b;

  INSERT INTO public.tenant_hiring_applications (tenant_id, opening_id, full_name, email, status)
  VALUES (tenant_a, opening_a, 'Alex Applicant', 'alex-' || tenant_a || '@example.test', 'confirmed')
  RETURNING id INTO application_a;
  INSERT INTO public.tenant_hiring_applications (tenant_id, opening_id, full_name, email, status)
  VALUES (tenant_b, opening_b, 'Blake Applicant', 'blake-' || tenant_b || '@example.test', 'confirmed')
  RETURNING id INTO application_b;

  INSERT INTO public.tenant_hiring_slots (
    tenant_id, opening_id, starts_at, duration_minutes, meeting_text, held_by_application_id
  ) VALUES (
    tenant_a, opening_a, now() + interval '1 day', 120, 'Shop', application_a
  ) RETURNING id INTO slot_a;
  INSERT INTO public.tenant_hiring_slots (
    tenant_id, opening_id, starts_at, duration_minutes, meeting_text, held_by_application_id
  ) VALUES (
    tenant_b, opening_b, now() + interval '1 day', 120, 'Other shop', application_b
  ) RETURNING id INTO slot_b;

  INSERT INTO public.tenant_hiring_shadows (
    tenant_id,
    application_id,
    slot_id,
    visit_id,
    accompanied_by_user_id,
    meeting_text,
    customer_site,
    agreed_duration_minutes,
    agreed_pay_cents,
    outcome
  ) VALUES (
    tenant_a,
    application_a,
    slot_a,
    visit_a,
    lead_id,
    'Meet at the shop at 7:45',
    false,
    120,
    3600,
    'pending'
  ) RETURNING id INTO shadow_a;

  SELECT count(*) INTO assignee_count
  FROM public.tenant_scheduled_visit_assignees
  WHERE visit_id = visit_a;
  IF assignee_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'shadow insert changed visit assignees (% )', assignee_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.tenant_hiring_shadows
    WHERE id = shadow_a
      AND meeting_text = '418 Palm Bay Road'
  ) THEN
    RAISE EXCEPTION 'customer address was copied into meeting_text';
  END IF;

  INSERT INTO public.tenant_hiring_applications (tenant_id, opening_id, full_name, email, status)
  VALUES (tenant_a, opening_a, 'Casey Applicant', 'casey-' || tenant_a || '@example.test', 'confirmed')
  RETURNING id INTO application_cross;

  BEGIN
    INSERT INTO public.tenant_hiring_shadows (
      tenant_id, application_id, slot_id, visit_id, accompanied_by_user_id, meeting_text
    ) VALUES (
      tenant_a, application_cross, slot_a, visit_b, lead_id, 'Shop'
    );
    RAISE EXCEPTION 'cross-tenant visit was linked';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%visit must belong%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    UPDATE public.tenant_hiring_shadows
    SET visit_id = visit_b
    WHERE id = shadow_a;
    RAISE EXCEPTION 'cross-tenant visit update was stored';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%visit must belong%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    UPDATE public.tenant_hiring_shadows
    SET accompanied_by_user_id = other_id
    WHERE id = shadow_a;
    RAISE EXCEPTION 'cross-tenant member was stored';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%accompanying member must belong%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    UPDATE public.tenant_hiring_shadows
    SET meeting_text = '418 Palm Bay Road'
    WHERE id = shadow_a;
    RAISE EXCEPTION 'customer address was copied into meeting_text';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%meeting point must not copy%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    UPDATE public.tenant_hiring_shadows
    SET customer_site = true
    WHERE id = shadow_a;
    RAISE EXCEPTION 'customer site without attestation was stored';
  EXCEPTION
    WHEN check_violation THEN
      IF SQLERRM NOT LIKE '%tenant_hiring_shadows_customer_site_check%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    UPDATE public.tenant_hiring_shadows
    SET
      customer_site = true,
      accompanied_by_user_id = null,
      background_check_attested_at = now(),
      background_check_attested_by = owner_id
    WHERE id = shadow_a;
    RAISE EXCEPTION 'customer site without an accompanying member was stored';
  EXCEPTION
    WHEN check_violation THEN
      IF SQLERRM NOT LIKE '%tenant_hiring_shadows_customer_site_check%' THEN
        RAISE;
      END IF;
  END;

  UPDATE public.tenant_hiring_shadows
  SET
    customer_site = true,
    accompanied_by_user_id = lead_id,
    background_check_attested_at = now(),
    background_check_attested_by = owner_id,
    outcome = 'completed',
    outcome_recorded_at = now(),
    outcome_recorded_by = owner_id
  WHERE id = shadow_a;

  BEGIN
    UPDATE public.tenant_hiring_shadows
    SET outcome = 'pending', outcome_recorded_at = null, outcome_recorded_by = null
    WHERE id = shadow_a;
    RAISE EXCEPTION 'recorded outcome returned to pending';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%recorded outcome cannot return to pending%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    UPDATE public.tenant_hiring_shadows
    SET agreed_pay_cents = -1
    WHERE id = shadow_a;
    RAISE EXCEPTION 'negative shadow pay was stored';
  EXCEPTION
    WHEN check_violation THEN
      IF SQLERRM NOT LIKE '%tenant_hiring_shadows_pay_check%' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    INSERT INTO public.tenant_hiring_applications (
      tenant_id, opening_id, full_name, email, status
    ) VALUES (
      tenant_a, opening_office, 'Office Person', 'office-' || tenant_a || '@example.test', 'confirmed'
    ) RETURNING id INTO application_office;
    INSERT INTO public.tenant_hiring_slots (
      tenant_id, opening_id, starts_at, meeting_text, held_by_application_id
    ) VALUES (
      tenant_a, opening_office, now() + interval '2 days', 'Office', application_office
    ) RETURNING id INTO slot_office;
    INSERT INTO public.tenant_hiring_shadows (
      tenant_id, application_id, slot_id, accompanied_by_user_id, meeting_text
    ) VALUES (
      tenant_a, application_office, slot_office, lead_id, 'Office'
    );
    RAISE EXCEPTION 'office opening stored a shadow';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '%only a field paid-shadow%' THEN
        RAISE;
      END IF;
  END;

  SELECT count(*) INTO assignee_count
  FROM public.tenant_scheduled_visit_assignees
  WHERE visit_id = visit_a;
  IF assignee_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'shadow outcome changed visit assignees (% )', assignee_count;
  END IF;

  INSERT INTO public.tenant_hiring_shadows (
    tenant_id, application_id, slot_id, accompanied_by_user_id, meeting_text
  ) VALUES (
    tenant_b, application_b, slot_b, other_id, 'Other shop door'
  );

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

  SELECT count(*) INTO own_count FROM public.tenant_hiring_shadows WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_hiring_shadows WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner shadow read leaked (own %, other %)', own_count, cross_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', employee_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', employee_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  SELECT count(*) INTO own_count FROM public.tenant_hiring_shadows WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'field employee without hiring access read % shadows', own_count;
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
  SELECT count(*) INTO own_count FROM public.tenant_hiring_shadows;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer read % shadows', own_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', other_id::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee'),
      'user_metadata', json_build_object('tenant_role', 'owner', 'current_tenant_id', tenant_a)
    )::text,
    true
  );
  SELECT count(*) INTO cross_count FROM public.tenant_hiring_shadows WHERE tenant_id = tenant_a;
  SELECT count(*) INTO own_count FROM public.tenant_hiring_shadows WHERE tenant_id = tenant_b;
  IF cross_count IS DISTINCT FROM 0 OR own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'other workspace shadow read leaked (A %, B %)', cross_count, own_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_hiring_shadows (
      tenant_id, application_id, slot_id, accompanied_by_user_id, meeting_text
    ) VALUES (
      tenant_a, application_a, slot_a, lead_id, 'Forged'
    );
    RAISE EXCEPTION 'authenticated insert should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
