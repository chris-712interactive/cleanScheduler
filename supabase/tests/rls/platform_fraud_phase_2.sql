-- Platform fraud phase 2 RLS. Platform admins can read signals and playbook runs.
-- Tenant members, including owners, and the sales role cannot. Authenticated
-- cannot insert or update. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/platform_fraud_phase_2.sql

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  tenant_a uuid;
  tenant_b uuid;
  staff_count integer;
  member_count integer;
  sales_count integer;
  forced boolean;
  path_set boolean;
BEGIN
  IF to_regclass('public.platform_fraud_signals') IS NULL
    OR to_regclass('public.platform_fraud_playbook_runs') IS NULL THEN
    RAISE EXCEPTION 'platform fraud phase 2 tables are missing';
  END IF;

  SELECT c.relforcerowsecurity
  INTO forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'platform_fraud_signals';
  IF forced IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'platform_fraud_signals is not FORCE ROW LEVEL SECURITY';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'platform_fraud_staff_can_read'
      AND 'search_path=public' = ANY (p.proconfig)
  )
  INTO path_set;
  IF NOT path_set THEN
    RAISE EXCEPTION 'platform_fraud_staff_can_read search_path is not pinned to public';
  END IF;

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsfra' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), 'RLS Fraud A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsfrb' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), 'RLS Fraud B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.platform_fraud_signals (
    tenant_id, signal_key, window_start, score, severity, title, detail
  ) VALUES
    (tenant_a, 'dispute_count', current_date, 80, 'high', 'Connect disputes', '2 disputes in 30 days'),
    (tenant_b, 'velocity_blocks', current_date, 55, 'watch', 'Connect velocity blocks', '1 velocity block in 7 days');

  INSERT INTO public.platform_fraud_playbook_runs (
    tenant_id, reason, stripe_action, block_owner_email, outcome, steps
  ) VALUES (
    tenant_a, 'Suspected card testing', 'none', false, 'applied', '[]'::jsonb
  );

  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', gen_random_uuid()::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  PERFORM set_config(
    'request.jwt.claim',
    json_build_object(
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'employee')
    )::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT count(*) INTO member_count FROM public.platform_fraud_signals;
  IF member_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'tenant member read platform fraud signals (% rows)', member_count;
  END IF;
  SELECT count(*) INTO member_count FROM public.platform_fraud_playbook_runs;
  IF member_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'tenant member read playbook runs (% rows)', member_count;
  END IF;

  BEGIN
    INSERT INTO public.platform_fraud_signals (
      tenant_id, signal_key, window_start, score, severity, title, detail
    ) VALUES (
      tenant_a, 'checkout_burst', current_date, 50, 'watch', 'Checkout burst', '4 checkout starts in 24 hours'
    );
    RAISE EXCEPTION 'authenticated insert into fraud signals should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  EXECUTE 'RESET ROLE';
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', gen_random_uuid()::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'sales')
    )::text,
    true
  );
  PERFORM set_config(
    'request.jwt.claim',
    json_build_object(
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'sales')
    )::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO sales_count FROM public.platform_fraud_signals;
  IF sales_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'sales role read platform fraud signals (% rows)', sales_count;
  END IF;

  EXECUTE 'RESET ROLE';
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', gen_random_uuid()::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'admin')
    )::text,
    true
  );
  PERFORM set_config(
    'request.jwt.claim',
    json_build_object(
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', 'admin')
    )::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';

  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'platform admin JWT was not recognized';
  END IF;

  SELECT count(*) INTO staff_count FROM public.platform_fraud_signals;
  IF staff_count IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'platform admin signal read count %', staff_count;
  END IF;
  SELECT count(*) INTO staff_count
  FROM public.platform_fraud_playbook_runs
  WHERE tenant_id = tenant_a;
  IF staff_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'platform admin playbook read count %', staff_count;
  END IF;

  BEGIN
    UPDATE public.platform_fraud_signals SET status = 'dismissed' WHERE tenant_id = tenant_a;
    RAISE EXCEPTION 'platform admin update of fraud signals should be rejected';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
