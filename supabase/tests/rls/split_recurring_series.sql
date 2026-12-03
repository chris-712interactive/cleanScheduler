-- split_recurring_series is service-role only and one transaction.
-- A visit or customer from another tenant is rejected.
-- A write that fails after the new series is inserted leaves the original series.
-- The same new series id splits once, then returns split again.
-- The script rolls back. It does not skip.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/split_recurring_series.sql

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  identity_b uuid;
  customer_a uuid;
  customer_b uuid;
  rule_a uuid;
  visit_a1 uuid;
  visit_a2 uuid;
  visit_b uuid;
  new_id uuid;
  failed_id uuid;
  other_id uuid;
  result jsonb;
  repeated jsonb;
  fn text := 'public.split_recurring_series(uuid, uuid, jsonb)';
  anon_exec boolean;
  auth_exec boolean;
  public_exec boolean;
  service_exec boolean;
  definer boolean;
  config text[];
  rule_count integer;
  skip_count integer;
  saved_rule uuid;
  saved_start timestamptz;
  saved_rrule text;
  visit_b_title text;
  payload jsonb;
  old_rrule text := 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1';
  closed_rrule text := 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1;UNTIL=20260608T125959Z';
  new_rrule text := 'FREQ=WEEKLY;BYDAY=TU;INTERVAL=1';
BEGIN
  IF to_regprocedure(fn) IS NULL THEN
    RAISE EXCEPTION 'split_recurring_series is missing';
  END IF;

  SELECT p.prosecdef, p.proconfig
    INTO definer, config
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'split_recurring_series'
    AND pg_get_function_identity_arguments(p.oid) IN (
      'uuid, uuid, jsonb',
      'p_tenant_id uuid, p_old_rule_id uuid, p_split jsonb'
    );

  IF definer IS DISTINCT FROM true OR config::text NOT LIKE '%search_path=public%' THEN
    RAISE EXCEPTION 'split_recurring_series must be security definer with search_path=public (config %)', config;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'series split requires anon, authenticated, and service_role';
  END IF;

  SELECT has_function_privilege('anon', fn, 'execute') INTO anon_exec;
  SELECT has_function_privilege('authenticated', fn, 'execute') INTO auth_exec;
  SELECT has_function_privilege('public', fn, 'execute') INTO public_exec;
  SELECT has_function_privilege('service_role', fn, 'execute') INTO service_exec;

  IF anon_exec OR auth_exec OR public_exec OR NOT service_exec THEN
    RAISE EXCEPTION 'series split execute grants are wrong (anon %, authenticated %, public %, service_role %)',
      anon_exec, auth_exec, public_exec, service_exec;
  END IF;

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsspl' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), 'RLS split A')
  RETURNING id INTO tenant_a;

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsspm' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), 'RLS split B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-split-a-' || tenant_a || '@example.test', 'RLS Split A')
  RETURNING id INTO identity_a;

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-split-b-' || tenant_b || '@example.test', 'RLS Split B')
  RETURNING id INTO identity_b;

  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;

  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_b, 'active')
  RETURNING id INTO customer_b;

  INSERT INTO public.recurring_appointment_rules (
    tenant_id, customer_id, title, rrule_definition, anchor_starts_at, visit_duration_minutes, horizon_days
  ) VALUES (
    tenant_a, customer_a, 'Weekly', old_rrule, '2026-06-01 13:00:00+00', 120, 60
  ) RETURNING id INTO rule_a;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, recurring_rule_id, title, starts_at, ends_at
  ) VALUES (
    tenant_a, customer_a, rule_a, 'Weekly', '2026-06-08 13:00:00+00', '2026-06-08 15:00:00+00'
  ) RETURNING id INTO visit_a1;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, recurring_rule_id, title, starts_at, ends_at
  ) VALUES (
    tenant_a, customer_a, rule_a, 'Weekly', '2026-06-15 13:00:00+00', '2026-06-15 15:00:00+00'
  ) RETURNING id INTO visit_a2;

  INSERT INTO public.tenant_scheduled_visits (
    tenant_id, customer_id, title, starts_at, ends_at
  ) VALUES (
    tenant_b, customer_b, 'Other tenant', '2026-06-08 13:00:00+00', '2026-06-08 15:00:00+00'
  ) RETURNING id INTO visit_b;

  failed_id := gen_random_uuid();
  result := public.split_recurring_series(
    tenant_b,
    rule_a,
    jsonb_build_object(
      'new_rule', jsonb_build_object(
        'id', failed_id,
        'customer_id', customer_a,
        'property_id', null,
        'quote_id', null,
        'expected_amount_cents', 1000,
        'title', 'Weekly',
        'rrule_definition', new_rrule,
        'anchor_starts_at', '2026-06-09 14:00:00+00',
        'visit_duration_minutes', 120,
        'horizon_days', 60,
        'is_active', true
      ),
      'old_rule', jsonb_build_object('rrule_definition', closed_rrule, 'is_active', true),
      'visits', '[]'::jsonb,
      'crew', null,
      'skips', '[]'::jsonb
    )
  );
  IF result->>'status' IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'other tenant should be not_found, saw %', result;
  END IF;
  IF EXISTS (SELECT 1 FROM public.recurring_appointment_rules WHERE id = failed_id) THEN
    RAISE EXCEPTION 'not_found still inserted a series';
  END IF;

  payload := jsonb_build_object(
    'new_rule', jsonb_build_object(
      'id', gen_random_uuid(),
      'customer_id', customer_a,
      'property_id', null,
      'quote_id', null,
      'expected_amount_cents', 1000,
      'title', 'Weekly',
      'rrule_definition', new_rrule,
      'anchor_starts_at', '2026-06-09 14:00:00+00',
      'visit_duration_minutes', 120,
      'horizon_days', 60,
      'is_active', true
    ),
    'old_rule', jsonb_build_object('rrule_definition', closed_rrule, 'is_active', true),
    'visits', jsonb_build_array(
      jsonb_build_object(
        'id', visit_a1,
        'starts_at', '2026-06-09 14:00:00+00',
        'ends_at', '2026-06-09 16:00:00+00',
        'set_title', false,
        'set_notes', false,
        'set_price', false,
        'set_staffing', false
      ),
      jsonb_build_object(
        'id', visit_b,
        'starts_at', '2026-06-16 14:00:00+00',
        'ends_at', '2026-06-16 16:00:00+00',
        'set_title', false,
        'set_notes', false,
        'set_price', false,
        'set_staffing', false
      )
    ),
    'crew', null,
    'skips', '[]'::jsonb
  );
  result := public.split_recurring_series(tenant_a, rule_a, payload);
  IF result->>'status' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'other tenant visit should be conflict, saw %', result;
  END IF;

  SELECT title INTO visit_b_title FROM public.tenant_scheduled_visits WHERE id = visit_b;
  IF visit_b_title IS DISTINCT FROM 'Other tenant' THEN
    RAISE EXCEPTION 'other tenant visit changed to %', visit_b_title;
  END IF;
  IF EXISTS (SELECT 1 FROM public.recurring_appointment_rules WHERE id = (payload #>> '{new_rule,id}')::uuid) THEN
    RAISE EXCEPTION 'rejected visit still inserted a series';
  END IF;

  payload := jsonb_build_object(
    'new_rule', jsonb_build_object(
      'id', gen_random_uuid(),
      'customer_id', customer_b,
      'property_id', null,
      'quote_id', null,
      'expected_amount_cents', 1000,
      'title', 'Weekly',
      'rrule_definition', new_rrule,
      'anchor_starts_at', '2026-06-09 14:00:00+00',
      'visit_duration_minutes', 120,
      'horizon_days', 60,
      'is_active', true
    ),
    'old_rule', jsonb_build_object('rrule_definition', closed_rrule, 'is_active', false),
    'visits', '[]'::jsonb,
    'crew', null,
    'skips', '[]'::jsonb
  );
  result := public.split_recurring_series(tenant_a, rule_a, payload);
  IF result->>'status' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'other tenant customer should be conflict, saw %', result;
  END IF;
  IF EXISTS (SELECT 1 FROM public.recurring_appointment_rules WHERE id = (payload #>> '{new_rule,id}')::uuid) THEN
    RAISE EXCEPTION 'rejected customer still inserted a series';
  END IF;

  payload := jsonb_build_object(
    'new_rule', jsonb_build_object(
      'id', gen_random_uuid(),
      'customer_id', customer_a,
      'property_id', null,
      'quote_id', null,
      'expected_amount_cents', 1000,
      'title', 'Weekly',
      'rrule_definition', new_rrule,
      'anchor_starts_at', '2026-06-09 14:00:00+00',
      'visit_duration_minutes', 120,
      'horizon_days', 60,
      'is_active', true
    ),
    'old_rule', jsonb_build_object('rrule_definition', closed_rrule, 'is_active', true),
    'visits', jsonb_build_array(
      jsonb_build_object(
        'id', visit_a1,
        'starts_at', '2026-06-09 14:00:00+00',
        'ends_at', '2026-06-09 16:00:00+00',
        'set_title', false,
        'set_notes', false,
        'set_price', false,
        'set_staffing', false
      )
    ),
    'crew', jsonb_build_array(
      jsonb_build_object('visit_id', visit_a1, 'user_ids', jsonb_build_array(gen_random_uuid()))
    ),
    'skips', '[]'::jsonb
  );
  result := public.split_recurring_series(tenant_a, rule_a, payload);
  IF result->>'status' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'crew outside the tenant should be conflict, saw %', result;
  END IF;
  IF EXISTS (SELECT 1 FROM public.recurring_appointment_rules WHERE id = (payload #>> '{new_rule,id}')::uuid) THEN
    RAISE EXCEPTION 'rejected crew still inserted a series';
  END IF;

  failed_id := gen_random_uuid();
  result := public.split_recurring_series(
    tenant_a,
    rule_a,
    jsonb_build_object(
      'new_rule', jsonb_build_object(
        'id', failed_id,
        'customer_id', customer_a,
        'property_id', null,
        'quote_id', null,
        'expected_amount_cents', 1000,
        'title', 'Weekly',
        'rrule_definition', new_rrule,
        'anchor_starts_at', '2026-06-09 14:00:00+00',
        'visit_duration_minutes', 120,
        'horizon_days', 60,
        'is_active', true
      ),
      'old_rule', jsonb_build_object('rrule_definition', closed_rrule, 'is_active', false),
      'visits', jsonb_build_array(
        jsonb_build_object(
          'id', visit_a1,
          'starts_at', '2026-06-09 14:00:00+00',
          'ends_at', '2026-06-09 16:00:00+00',
          'set_title', false,
          'set_notes', false,
          'set_price', false,
          'set_staffing', false
        ),
        jsonb_build_object(
          'id', visit_a2,
          'starts_at', '2026-06-09 14:00:00+00',
          'ends_at', '2026-06-09 16:00:00+00',
          'set_title', false,
          'set_notes', false,
          'set_price', false,
          'set_staffing', false
        )
      ),
      'crew', null,
      'skips', jsonb_build_array(
        jsonb_build_object(
          'recurring_rule_id', rule_a,
          'starts_at', '2026-06-08 13:00:00+00',
          'visit_id', visit_a1
        )
      )
    )
  );
  IF result->>'status' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'partial split should be conflict, saw %', result;
  END IF;
  IF EXISTS (SELECT 1 FROM public.recurring_appointment_rules WHERE id = failed_id) THEN
    RAISE EXCEPTION 'failed split left the new series in place';
  END IF;

  SELECT rrule_definition INTO saved_rrule
  FROM public.recurring_appointment_rules
  WHERE id = rule_a AND tenant_id = tenant_a;
  IF saved_rrule IS DISTINCT FROM old_rrule THEN
    RAISE EXCEPTION 'failed split changed the source rule to %', saved_rrule;
  END IF;

  SELECT recurring_rule_id, starts_at INTO saved_rule, saved_start
  FROM public.tenant_scheduled_visits
  WHERE id = visit_a1;
  IF saved_rule IS DISTINCT FROM rule_a OR saved_start IS DISTINCT FROM '2026-06-08 13:00:00+00' THEN
    RAISE EXCEPTION 'failed split changed visit 1 (rule %, start %)', saved_rule, saved_start;
  END IF;

  SELECT recurring_rule_id, starts_at INTO saved_rule, saved_start
  FROM public.tenant_scheduled_visits
  WHERE id = visit_a2;
  IF saved_rule IS DISTINCT FROM rule_a OR saved_start IS DISTINCT FROM '2026-06-15 13:00:00+00' THEN
    RAISE EXCEPTION 'failed split changed visit 2 (rule %, start %)', saved_rule, saved_start;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.recurring_appointment_occurrence_skips WHERE recurring_rule_id = rule_a
  ) THEN
    RAISE EXCEPTION 'failed split left a skip';
  END IF;

  new_id := gen_random_uuid();
  payload := jsonb_build_object(
    'new_rule', jsonb_build_object(
      'id', new_id,
      'customer_id', customer_a,
      'property_id', null,
      'quote_id', null,
      'expected_amount_cents', 1000,
      'title', 'Weekly',
      'rrule_definition', new_rrule,
      'anchor_starts_at', '2026-06-09 14:00:00+00',
      'visit_duration_minutes', 120,
      'horizon_days', 60,
      'is_active', true
    ),
    'old_rule', jsonb_build_object('rrule_definition', closed_rrule, 'is_active', true),
    'visits', jsonb_build_array(
      jsonb_build_object(
        'id', visit_a1,
        'starts_at', '2026-06-09 14:00:00+00',
        'ends_at', '2026-06-09 16:00:00+00',
        'set_title', false,
        'set_notes', false,
        'set_price', true,
        'expected_amount_cents', 1800,
        'set_staffing', false
      ),
      jsonb_build_object(
        'id', visit_a2,
        'starts_at', '2026-06-16 14:00:00+00',
        'ends_at', '2026-06-16 16:00:00+00',
        'set_title', false,
        'set_notes', false,
        'set_price', true,
        'expected_amount_cents', 1800,
        'set_staffing', false
      )
    ),
    'crew', null,
    'skips', jsonb_build_array(
      jsonb_build_object(
        'recurring_rule_id', rule_a,
        'starts_at', '2026-06-08 13:00:00+00',
        'visit_id', visit_a1
      )
    )
  );
  result := public.split_recurring_series(tenant_a, rule_a, payload);
  IF result->>'status' IS DISTINCT FROM 'split' OR (result->>'new_series_id')::uuid IS DISTINCT FROM new_id THEN
    RAISE EXCEPTION 'split should return the new series, saw %', result;
  END IF;

  SELECT count(*) INTO rule_count
  FROM public.recurring_appointment_rules
  WHERE tenant_id = tenant_a;
  IF rule_count IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'split should leave two rules, saw %', rule_count;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.recurring_appointment_rules
    WHERE id = new_id
      AND tenant_id = tenant_a
      AND customer_id = customer_a
      AND rrule_definition = new_rrule
      AND is_active
  ) THEN
    RAISE EXCEPTION 'new series row does not belong to the tenant';
  END IF;

  SELECT rrule_definition INTO saved_rrule
  FROM public.recurring_appointment_rules
  WHERE id = rule_a;
  IF saved_rrule IS DISTINCT FROM closed_rrule THEN
    RAISE EXCEPTION 'source rule was not closed, saw %', saved_rrule;
  END IF;

  SELECT recurring_rule_id, starts_at INTO saved_rule, saved_start
  FROM public.tenant_scheduled_visits
  WHERE id = visit_a2 AND tenant_id = tenant_a AND expected_amount_cents = 1800;
  IF saved_rule IS DISTINCT FROM new_id OR saved_start IS DISTINCT FROM '2026-06-16 14:00:00+00' THEN
    RAISE EXCEPTION 'visit 2 was not moved (rule %, start %)', saved_rule, saved_start;
  END IF;

  SELECT count(*) INTO skip_count
  FROM public.recurring_appointment_occurrence_skips
  WHERE recurring_rule_id = rule_a
    AND starts_at = '2026-06-08 13:00:00+00'
    AND visit_id = visit_a1;
  IF skip_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'split should write one skip, saw %', skip_count;
  END IF;

  repeated := public.split_recurring_series(tenant_a, rule_a, payload);
  IF repeated->>'status' IS DISTINCT FROM 'split'
     OR (repeated->>'new_series_id')::uuid IS DISTINCT FROM new_id THEN
    RAISE EXCEPTION 'repeat should return the same series, saw %', repeated;
  END IF;

  SELECT count(*) INTO rule_count
  FROM public.recurring_appointment_rules
  WHERE tenant_id = tenant_a;
  IF rule_count IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'repeat inserted another rule, saw %', rule_count;
  END IF;

  SELECT count(*) INTO skip_count
  FROM public.recurring_appointment_occurrence_skips
  WHERE recurring_rule_id IN (rule_a, new_id);
  IF skip_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'repeat wrote another skip, saw %', skip_count;
  END IF;

  other_id := gen_random_uuid();
  payload := jsonb_set(payload, '{new_rule,id}', to_jsonb(other_id));
  result := public.split_recurring_series(tenant_a, rule_a, payload);
  IF result->>'status' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'second split of a closed series should be conflict, saw %', result;
  END IF;
  IF EXISTS (SELECT 1 FROM public.recurring_appointment_rules WHERE id = other_id) THEN
    RAISE EXCEPTION 'rejected repeat inserted a series';
  END IF;

  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.split_recurring_series(tenant_a, rule_a, '{}'::jsonb);
    RAISE EXCEPTION 'authenticated should not execute split_recurring_series';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
