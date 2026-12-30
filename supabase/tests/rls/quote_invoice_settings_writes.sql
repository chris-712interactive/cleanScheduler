-- Quote, invoice, zone, and operational-settings write RLS. Viewers, field
-- employees, inactive members, and other workspaces cannot insert, update, or
-- delete. Owners and admins of the same workspace can. Member reads stay open.
-- Customer invoice and payment reads stay open. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/quote_invoice_settings_writes.sql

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

CREATE FUNCTION pg_temp.act_as(p_user uuid, p_app_role text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', p_user::text,
      'role', 'authenticated',
      'app_metadata', json_build_object('app_role', p_app_role)
    )::text,
    true
  );
END;
$$;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  employee_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  inactive_id uuid := gen_random_uuid();
  other_owner_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  customer_user_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  identity_a uuid;
  identity_b uuid;
  customer_a uuid;
  customer_b uuid;
  stage_a uuid;
  stage_b uuid;
  quote_a uuid;
  quote_b uuid;
  line_a uuid;
  invoice_a uuid;
  invoice_b uuid;
  payment_a uuid;
  zone_a uuid;
  zone_b uuid;
  coverage_a uuid;
  own_count integer;
  cross_count integer;
  changed integer;
  grant_id uuid;
BEGIN
  IF to_regclass('public.tenant_quotes') IS NULL
     OR to_regclass('public.tenant_quote_line_items') IS NULL
     OR to_regclass('public.tenant_invoices') IS NULL
     OR to_regclass('public.tenant_invoice_payments') IS NULL
     OR to_regclass('public.tenant_service_zones') IS NULL
     OR to_regclass('public.tenant_instant_booking_zone_coverage') IS NULL
     OR to_regclass('public.tenant_operational_settings') IS NULL THEN
    RAISE EXCEPTION 'quote, invoice, zone, or settings table is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quotes'
      AND policyname = 'tenant_quotes_admin_or_tenant_member_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_quotes_admin_or_tenant_member_read is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_quotes'
      AND policyname = 'tenant_quotes_admin_or_tenant_member_write'
  ) THEN
    RAISE EXCEPTION 'tenant_quotes_admin_or_tenant_member_write is still present';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_invoices'
      AND policyname = 'tenant_invoices_member_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_invoices_member_read is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_invoices'
      AND policyname = 'tenant_invoices_customer_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_invoices_customer_read is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_invoice_payments'
      AND policyname = 'tenant_invoice_payments_customer_read' AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'tenant_invoice_payments_customer_read is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_service_zones'
      AND policyname = 'tenant_service_zones_member_all'
  ) THEN
    RAISE EXCEPTION 'tenant_service_zones_member_all is still present';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_instant_booking_zone_coverage'
      AND policyname = 'tenant_instant_booking_zone_coverage_member_all'
  ) THEN
    RAISE EXCEPTION 'tenant_instant_booking_zone_coverage_member_all is still present';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_quotes TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_quote_line_items TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_invoices TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_invoice_payments TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_service_zones TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_instant_booking_zone_coverage TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_operational_settings TO authenticated;
  GRANT SELECT ON TABLE public.customers TO authenticated;
  GRANT SELECT ON TABLE public.tenant_scheduled_visits TO authenticated;
  GRANT SELECT ON TABLE public.tenant_customer_properties TO authenticated;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-qis-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'rls-qis-admin-' || admin_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(employee_id, 'rls-qis-employee-' || employee_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(viewer_id, 'rls-qis-viewer-' || viewer_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(inactive_id, 'rls-qis-inactive-' || inactive_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_owner_id, 'rls-qis-other-' || other_owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-qis-staff-' || staff_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(customer_user_id, 'rls-qis-customer-' || customer_user_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqisa' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Quote Invoice A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsqisb' || substr(replace(owner_id::text, '-', ''), 13, 12), 'RLS Quote Invoice B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.customer_identities (email, full_name, auth_user_id)
  VALUES ('rls-qis-customer-a-' || tenant_a || '@example.test', 'RLS Customer A', customer_user_id)
  RETURNING id INTO identity_a;
  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-qis-customer-b-' || tenant_b || '@example.test', 'RLS Customer B')
  RETURNING id INTO identity_b;

  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_b, identity_b, 'active')
  RETURNING id INTO customer_b;

  INSERT INTO public.tenant_quote_pipeline_stages (
    tenant_id, name, sort_order, is_system, system_status, on_enter_status
  )
  VALUES (tenant_a, 'Draft', 0, true, 'draft', 'draft')
  RETURNING id INTO stage_a;

  INSERT INTO public.tenant_quote_pipeline_stages (
    tenant_id, name, sort_order, is_system, system_status, on_enter_status
  )
  VALUES (tenant_b, 'Draft', 0, true, 'draft', 'draft')
  RETURNING id INTO stage_b;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', true),
    (tenant_a, admin_id, 'admin', true),
    (tenant_a, employee_id, 'employee', true),
    (tenant_a, viewer_id, 'viewer', true),
    (tenant_a, inactive_id, 'employee', false),
    (tenant_b, other_owner_id, 'owner', true);

  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id)
  VALUES (tenant_a, customer_a, 'Office quote', stage_a)
  RETURNING id INTO quote_a;
  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id)
  VALUES (tenant_b, customer_b, 'Other quote', stage_b)
  RETURNING id INTO quote_b;

  INSERT INTO public.tenant_quote_line_items (quote_id, tenant_id, service_label, amount_cents)
  VALUES (quote_a, tenant_a, 'Standard clean', 12000)
  RETURNING id INTO line_a;

  INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, status, amount_cents)
  VALUES (tenant_a, customer_a, 'Office invoice', 'open', 12000)
  RETURNING id INTO invoice_a;
  INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, status, amount_cents)
  VALUES (tenant_b, customer_b, 'Other invoice', 'open', 8000)
  RETURNING id INTO invoice_b;

  INSERT INTO public.tenant_invoice_payments (tenant_id, invoice_id, amount_cents, method)
  VALUES (tenant_a, invoice_a, 1000, 'cash')
  RETURNING id INTO payment_a;

  INSERT INTO public.tenant_service_zones (tenant_id, name)
  VALUES (tenant_a, 'North')
  RETURNING id INTO zone_a;
  INSERT INTO public.tenant_service_zones (tenant_id, name)
  VALUES (tenant_b, 'South')
  RETURNING id INTO zone_b;

  INSERT INTO public.tenant_instant_booking_zone_coverage (tenant_id, service_zone_id, postal_codes)
  VALUES (tenant_a, zone_a, array['33901'])
  RETURNING id INTO coverage_a;

  EXECUTE 'SET LOCAL ROLE authenticated';

  PERFORM pg_temp.act_as(employee_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quotes WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quotes WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee quote read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_quote_line_items WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee quote line read missed own rows (%)', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_invoices WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_invoices WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee invoice read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_invoice_payments WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee payment read missed own rows (%)', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_service_zones WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_service_zones WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'employee zone read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_instant_booking_zone_coverage WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee coverage read missed own rows (%)', own_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_operational_settings WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'employee settings read missed own rows (%)', own_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Employee quote', stage_a);
    RAISE EXCEPTION 'employee insert of a quote should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_quote_line_items (quote_id, tenant_id, service_label, amount_cents)
    VALUES (quote_a, tenant_a, 'Employee line', 100);
    RAISE EXCEPTION 'employee insert of a quote line should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, amount_cents)
    VALUES (tenant_a, customer_a, 'Employee invoice', 100);
    RAISE EXCEPTION 'employee insert of an invoice should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_invoice_payments (tenant_id, invoice_id, amount_cents, method)
    VALUES (tenant_a, invoice_a, 100, 'cash');
    RAISE EXCEPTION 'employee insert of a payment should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_service_zones (tenant_id, name) VALUES (tenant_a, 'Employee zone');
    RAISE EXCEPTION 'employee insert of a zone should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_instant_booking_zone_coverage (tenant_id, service_zone_id, postal_codes)
    VALUES (tenant_a, zone_a, array['33902']);
    RAISE EXCEPTION 'employee insert of zone coverage should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.tenant_operational_settings SET invoice_expectation = 'prepay' WHERE tenant_id = tenant_a;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 0 THEN
      RAISE EXCEPTION 'employee update changed % settings rows', changed;
    END IF;
  END;

  UPDATE public.tenant_quotes SET title = 'Hacked' WHERE id = quote_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee update changed % quotes', changed; END IF;
  UPDATE public.tenant_quote_line_items SET service_label = 'Hacked' WHERE id = line_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee update changed % quote lines', changed; END IF;
  UPDATE public.tenant_invoices SET title = 'Hacked' WHERE id = invoice_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee update changed % invoices', changed; END IF;
  UPDATE public.tenant_invoice_payments SET notes = 'Hacked' WHERE id = payment_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee update changed % payments', changed; END IF;
  UPDATE public.tenant_service_zones SET name = 'Hacked' WHERE id = zone_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee update changed % zones', changed; END IF;
  UPDATE public.tenant_instant_booking_zone_coverage SET postal_codes = array['00000'] WHERE id = coverage_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee update changed % coverage rows', changed; END IF;

  DELETE FROM public.tenant_quote_line_items WHERE id = line_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee delete removed % quote lines', changed; END IF;
  DELETE FROM public.tenant_quotes WHERE id = quote_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee delete removed % quotes', changed; END IF;
  DELETE FROM public.tenant_invoice_payments WHERE id = payment_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee delete removed % payments', changed; END IF;
  DELETE FROM public.tenant_invoices WHERE id = invoice_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee delete removed % invoices', changed; END IF;
  DELETE FROM public.tenant_instant_booking_zone_coverage WHERE id = coverage_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee delete removed % coverage rows', changed; END IF;
  DELETE FROM public.tenant_service_zones WHERE id = zone_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'employee delete removed % zones', changed; END IF;

  PERFORM pg_temp.act_as(viewer_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quotes WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_invoices WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'viewer quote or invoice read leaked (own quotes %, other invoices %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_service_zones WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_operational_settings WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'viewer zone or settings read missed own rows (zones %, settings %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Viewer quote', stage_a);
    RAISE EXCEPTION 'viewer insert of a quote should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, amount_cents)
    VALUES (tenant_a, customer_a, 'Viewer invoice', 100);
    RAISE EXCEPTION 'viewer insert of an invoice should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_service_zones (tenant_id, name) VALUES (tenant_a, 'Viewer zone');
    RAISE EXCEPTION 'viewer insert of a zone should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.tenant_quotes SET title = 'Viewer hack' WHERE id = quote_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'viewer update changed % quotes', changed; END IF;
  UPDATE public.tenant_invoices SET title = 'Viewer hack' WHERE id = invoice_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'viewer update changed % invoices', changed; END IF;
  UPDATE public.tenant_operational_settings SET invoice_expectation = 'prepay' WHERE tenant_id = tenant_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'viewer update changed % settings rows', changed; END IF;
  DELETE FROM public.tenant_quotes WHERE id = quote_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'viewer delete removed % quotes', changed; END IF;
  DELETE FROM public.tenant_invoice_payments WHERE id = payment_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'viewer delete removed % payments', changed; END IF;
  DELETE FROM public.tenant_service_zones WHERE id = zone_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'viewer delete removed % zones', changed; END IF;

  PERFORM pg_temp.act_as(inactive_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quotes WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'inactive member read % quotes', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Inactive quote', stage_a);
    RAISE EXCEPTION 'inactive member insert of a quote should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM pg_temp.act_as(other_owner_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quotes WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_invoices WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace owner read tenant A (quotes %, invoices %)', own_count, cross_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Stolen quote', stage_a);
    RAISE EXCEPTION 'other workspace owner insert of a quote should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, amount_cents)
    VALUES (tenant_a, customer_a, 'Stolen invoice', 100);
    RAISE EXCEPTION 'other workspace owner insert of an invoice should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.tenant_quotes SET title = 'Stolen' WHERE id = quote_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'other workspace owner update changed % quotes', changed; END IF;
  DELETE FROM public.tenant_service_zones WHERE id = zone_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'other workspace owner delete removed % zones', changed; END IF;

  PERFORM pg_temp.act_as(customer_user_id, 'customer');
  SELECT count(*) INTO own_count FROM public.tenant_invoices WHERE id = invoice_a;
  SELECT count(*) INTO cross_count FROM public.tenant_invoices WHERE id = invoice_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'customer invoice read leaked (own %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_invoice_payments WHERE id = payment_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'customer payment read missed own rows (%)', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, amount_cents)
    VALUES (tenant_a, customer_a, 'Customer invoice', 100);
    RAISE EXCEPTION 'customer insert of an invoice should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.tenant_invoices SET title = 'Customer hack' WHERE id = invoice_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'customer update changed % invoices', changed; END IF;

  PERFORM pg_temp.act_as(owner_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_quotes WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quotes WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'owner quote read leaked (own %, other %)', own_count, cross_count;
  END IF;
  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id)
  VALUES (tenant_a, customer_a, 'Owner quote', stage_a);
  UPDATE public.tenant_quotes SET title = 'Owner renamed' WHERE id = quote_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'owner update changed % quotes', changed; END IF;
  INSERT INTO public.tenant_quote_line_items (quote_id, tenant_id, service_label, amount_cents)
  VALUES (quote_a, tenant_a, 'Owner line', 500);
  UPDATE public.tenant_quote_line_items SET amount_cents = 13000 WHERE id = line_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'owner update changed % quote lines', changed; END IF;
  INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, amount_cents)
  VALUES (tenant_a, customer_a, 'Owner invoice', 500);
  UPDATE public.tenant_invoices SET title = 'Owner invoice renamed' WHERE id = invoice_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'owner update changed % invoices', changed; END IF;
  INSERT INTO public.tenant_invoice_payments (tenant_id, invoice_id, amount_cents, method)
  VALUES (tenant_a, invoice_a, 200, 'check');
  UPDATE public.tenant_invoice_payments SET notes = 'Owner note' WHERE id = payment_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'owner update changed % payments', changed; END IF;
  INSERT INTO public.tenant_service_zones (tenant_id, name) VALUES (tenant_a, 'Owner zone');
  UPDATE public.tenant_service_zones SET name = 'North renamed' WHERE id = zone_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'owner update changed % zones', changed; END IF;
  UPDATE public.tenant_instant_booking_zone_coverage SET postal_codes = array['33901', '33902'] WHERE id = coverage_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'owner update changed % coverage rows', changed; END IF;
  UPDATE public.tenant_operational_settings SET invoice_expectation = 'prepay' WHERE tenant_id = tenant_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'owner update changed % settings rows', changed; END IF;
  BEGIN
    INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_b, customer_b, 'Cross quote', stage_b);
    RAISE EXCEPTION 'owner insert into another workspace should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM pg_temp.act_as(admin_id, 'employee');
  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Admin quote', stage_a);
  UPDATE public.tenant_invoices SET notes = 'Admin note' WHERE id = invoice_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'admin update changed % invoices', changed; END IF;
  DELETE FROM public.tenant_quotes WHERE tenant_id = tenant_a AND title = 'Owner quote';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'admin delete removed % quotes', changed; END IF;
  DELETE FROM public.tenant_service_zones WHERE tenant_id = tenant_a AND name = 'Owner zone';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'admin delete removed % zones', changed; END IF;
  DELETE FROM public.tenant_quote_line_items WHERE tenant_id = tenant_a AND service_label = 'Owner line';
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'admin delete removed % quote lines', changed; END IF;

  PERFORM pg_temp.act_as(staff_id, 'admin');
  SELECT count(*) INTO own_count FROM public.tenant_quotes WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'platform admin without a support session read % quotes', own_count;
  END IF;
  BEGIN
    INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Staff quote', stage_a);
    RAISE EXCEPTION 'platform admin without a support session inserted a quote';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  RESET ROLE;
  INSERT INTO public.tenant_support_access_grants (
    tenant_id, granted_by_user_id, duration_minutes, granted_at, expires_at
  ) VALUES (
    tenant_a, owner_id, 240, now(), now() + interval '4 hours'
  ) RETURNING id INTO grant_id;
  INSERT INTO public.masquerade_sessions (
    admin_user_id, target_tenant_id, started_at, consent_grant_id
  ) VALUES (
    staff_id, tenant_a, now(), grant_id
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.act_as(staff_id, 'admin');
  SELECT count(*) INTO own_count FROM public.tenant_quotes WHERE tenant_id = tenant_a;
  SELECT count(*) INTO cross_count FROM public.tenant_quotes WHERE tenant_id = tenant_b;
  IF own_count < 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'support session quote read leaked (session %, other %)', own_count, cross_count;
  END IF;
  SELECT count(*) INTO own_count FROM public.tenant_invoices WHERE tenant_id = tenant_a;
  IF own_count < 1 THEN
    RAISE EXCEPTION 'support session invoice read missed rows (%)', own_count;
  END IF;
  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Support quote', stage_a);
  UPDATE public.tenant_service_zones SET name = 'Support zone' WHERE id = zone_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'support session update changed % zones', changed;
  END IF;
  UPDATE public.tenant_operational_settings SET invoice_expectation = 'pay_after_service' WHERE tenant_id = tenant_a;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'support session update changed % settings rows', changed;
  END IF;

  RESET ROLE;
  EXECUTE 'SET LOCAL ROLE service_role';
  INSERT INTO public.tenant_quotes (tenant_id, customer_id, title, pipeline_stage_id) VALUES (tenant_a, customer_a, 'Service role quote', stage_a);
  INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, amount_cents)
  VALUES (tenant_b, customer_b, 'Service role invoice', 100);
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_quotes WHERE tenant_id = tenant_a AND title = 'Service role quote'
  ) THEN
    RAISE EXCEPTION 'service role could not insert a quote';
  END IF;

  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_quotes WHERE id = quote_a AND title = 'Owner renamed'
  ) THEN
    RAISE EXCEPTION 'owner quote rename did not persist';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_quotes WHERE id = quote_b AND title <> 'Other quote'
  ) THEN
    RAISE EXCEPTION 'tenant B quote was changed';
  END IF;
  IF zone_b IS NULL THEN
    RAISE EXCEPTION 'zone fixture was incomplete';
  END IF;
END;
$$;

ROLLBACK;
