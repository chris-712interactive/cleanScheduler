-- Service import markers and function grants.
-- Authenticated clients cannot execute import_tenant_services.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/service_import.sql

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  tenant_a uuid;
  tenant_b uuid;
  fn_exec boolean;
begin
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tenant_service_templates'
      AND column_name = 'imported_service_id'
  ) THEN
    RAISE EXCEPTION 'imported_service_id is missing on tenant_service_templates';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tenant_instant_booking_offers'
      AND column_name = 'imported_service_id'
  ) THEN
    RAISE EXCEPTION 'imported_service_id is missing on tenant_instant_booking_offers';
  END IF;

  SELECT has_function_privilege('authenticated', 'public.import_tenant_services(uuid, text, boolean, jsonb)', 'execute')
    INTO fn_exec;
  IF fn_exec THEN
    RAISE EXCEPTION 'authenticated must not execute import_tenant_services';
  END IF;

  SELECT has_function_privilege('anon', 'public.import_tenant_services(uuid, text, boolean, jsonb)', 'execute')
    INTO fn_exec;
  IF fn_exec THEN
    RAISE EXCEPTION 'anon must not execute import_tenant_services';
  END IF;

  INSERT INTO public.tenants (slug, name)
  VALUES ('service-import-a-' || substr(gen_random_uuid()::text, 1, 8), 'Service Import A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('service-import-b-' || substr(gen_random_uuid()::text, 1, 8), 'Service Import B')
  RETURNING id INTO tenant_b;

  PERFORM public.import_tenant_services(
    tenant_a,
    'generic',
    true,
    jsonb_build_array(jsonb_build_object(
      'source_row', 2,
      'name', 'Imported patio clean',
      'imported_id', 'svc-a',
      'job_type', 'residential',
      'duration_minutes', 120,
      'crew_size', 1,
      'pricing_method', 'flat',
      'amount_cents', 15000,
      'create_offer', true
    ))
  );

  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_service_templates
    WHERE tenant_id = tenant_a
      AND imported_service_id = 'svc-a'
  ) THEN
    RAISE EXCEPTION 'import did not write the tenant A job type';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenant_service_templates
    WHERE tenant_id = tenant_b
      AND imported_service_id = 'svc-a'
  ) THEN
    RAISE EXCEPTION 'import wrote a job type into the other workspace';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenant_instant_booking_offers
    WHERE tenant_id = tenant_a
      AND imported_service_id = 'svc-a'
      AND is_active
  ) THEN
    RAISE EXCEPTION 'imported booking offer must stay inactive';
  END IF;

  PERFORM public.import_tenant_services(
    tenant_a,
    'generic',
    true,
    jsonb_build_array(jsonb_build_object(
      'source_row', 2,
      'name', 'Imported patio clean',
      'imported_id', 'svc-a',
      'job_type', 'residential',
      'duration_minutes', 120,
      'crew_size', 1,
      'pricing_method', 'flat',
      'amount_cents', 15000,
      'create_offer', true
    ))
  );

  IF (
    SELECT count(*) FROM public.tenant_service_templates
    WHERE tenant_id = tenant_a AND imported_service_id = 'svc-a'
  ) <> 1 THEN
    RAISE EXCEPTION 're-import created a duplicate job type';
  END IF;
END;
$$;

ROLLBACK;
