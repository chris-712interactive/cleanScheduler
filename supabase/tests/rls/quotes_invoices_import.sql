-- Quote and invoice import markers, function grants, payment totals, and
-- QuickBooks exclusion. Authenticated clients cannot execute the import
-- function. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/quotes_invoices_import.sql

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
  v_quote_id uuid;
  v_invoice_id uuid;
  paid integer;
  fn_exec boolean;
  queued integer;
begin
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tenant_quotes' AND column_name = 'imported_quote_id'
  ) THEN
    RAISE EXCEPTION 'imported_quote_id is missing on tenant_quotes';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tenant_invoices' AND column_name = 'imported_invoice_id'
  ) THEN
    RAISE EXCEPTION 'imported_invoice_id is missing on tenant_invoices';
  END IF;

  SELECT has_function_privilege(
    'authenticated',
    'public.import_tenant_quotes_invoices(uuid, text, text, uuid, jsonb)',
    'execute'
  ) INTO fn_exec;
  IF fn_exec THEN
    RAISE EXCEPTION 'authenticated must not execute import_tenant_quotes_invoices';
  END IF;

  INSERT INTO public.tenants (slug, name)
  VALUES ('billing-import-a-' || substr(gen_random_uuid()::text, 1, 8), 'Billing Import A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('billing-import-b-' || substr(gen_random_uuid()::text, 1, 8), 'Billing Import B')
  RETURNING id INTO tenant_b;

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('billing-import-a-' || tenant_a || '@example.test', 'Avery Owner')
  RETURNING id INTO identity_a;
  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('billing-import-b-' || tenant_b || '@example.test', 'Blair Owner')
  RETURNING id INTO identity_b;

  INSERT INTO public.customers (tenant_id, customer_identity_id, status, imported_at)
  VALUES (tenant_a, identity_a, 'active', now())
  RETURNING id INTO customer_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status, imported_at)
  VALUES (tenant_b, identity_b, 'active', now())
  RETURNING id INTO customer_b;

  PERFORM public.import_tenant_quotes_invoices(
    tenant_a,
    'quote',
    'generic',
    null,
    jsonb_build_array(jsonb_build_object(
      'source_row', '2',
      'imported_id', 'Q-100',
      'customer_id', customer_a,
      'title', 'Imported kitchen quote',
      'status', 'sent',
      'amount_cents', 18000
    ))
  );

  SELECT id INTO v_quote_id
  FROM public.tenant_quotes
  WHERE tenant_id = tenant_a AND imported_quote_id = 'Q-100';
  IF v_quote_id IS NULL THEN
    RAISE EXCEPTION 'quote import did not write the tenant A quote';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tenant_quotes
    WHERE tenant_id = tenant_b AND imported_quote_id = 'Q-100'
  ) THEN
    RAISE EXCEPTION 'quote import wrote into the other workspace';
  END IF;

  PERFORM public.import_tenant_quotes_invoices(
    tenant_a,
    'invoice',
    'generic',
    null,
    jsonb_build_array(jsonb_build_object(
      'source_row', '2',
      'imported_id', '0042',
      'customer_id', customer_a,
      'title', 'Imported kitchen invoice',
      'status', 'open',
      'amount_cents', 20000,
      'paid_cents', 5000,
      'due_date', '2026-01-15'
    ))
  );

  SELECT id, amount_paid_cents INTO v_invoice_id, paid
  FROM public.tenant_invoices
  WHERE tenant_id = tenant_a AND imported_invoice_id = '0042';
  IF v_invoice_id IS NULL THEN
    RAISE EXCEPTION 'invoice import did not write the tenant A invoice';
  END IF;
  IF paid <> 5000 THEN
    RAISE EXCEPTION 'historical imported payment did not update amount_paid_cents';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_invoice_payments p
    WHERE p.invoice_id = v_invoice_id AND p.is_imported_payment AND p.amount_cents = 5000
  ) THEN
    RAISE EXCEPTION 'historical imported payment was not marked imported';
  END IF;

  INSERT INTO public.tenant_quickbooks_connections (
    tenant_id, realm_id, environment, access_token_ciphertext, refresh_token_ciphertext,
    access_token_expires_at
  ) VALUES (
    tenant_a, '1234567890', 'sandbox', 'ciphertext-access', 'ciphertext-refresh', now() + interval '1 hour'
  );
  PERFORM public.enqueue_quickbooks_backfill(tenant_a);
  SELECT count(*) INTO queued
  FROM public.tenant_quickbooks_record_links
  WHERE tenant_id = tenant_a
    AND local_type in ('invoice', 'payment')
    AND local_id in (
      v_invoice_id,
      (SELECT p.id FROM public.tenant_invoice_payments p WHERE p.invoice_id = v_invoice_id LIMIT 1)
    );
  IF queued <> 0 THEN
    RAISE EXCEPTION 'QuickBooks backfill queued an imported invoice or payment';
  END IF;

  PERFORM public.import_tenant_quotes_invoices(
    tenant_a,
    'invoice',
    'generic',
    null,
    jsonb_build_array(jsonb_build_object(
      'source_row', '2',
      'imported_id', '0042',
      'customer_id', customer_a,
      'title', 'Imported kitchen invoice',
      'status', 'open',
      'amount_cents', 20000,
      'paid_cents', 5000,
      'due_date', '2026-01-15'
    ))
  );
  IF (
    SELECT count(*) FROM public.tenant_invoices
    WHERE tenant_id = tenant_a AND imported_invoice_id = '0042'
  ) <> 1 THEN
    RAISE EXCEPTION 're-import created a duplicate invoice';
  END IF;

  BEGIN
    PERFORM public.import_tenant_quotes_invoices(
      tenant_a,
      'invoice',
      'generic',
      null,
      jsonb_build_array(jsonb_build_object(
        'source_row', '3',
        'imported_id', '0099',
        'customer_id', customer_b,
        'title', 'Cross tenant',
        'amount_cents', 1000,
        'paid_cents', 0,
        'due_date', '2026-01-15'
      ))
    );
    IF EXISTS (
      SELECT 1 FROM public.tenant_invoices
      WHERE tenant_id = tenant_a AND imported_invoice_id = '0099'
    ) THEN
      RAISE EXCEPTION 'import accepted a customer from another workspace';
    END IF;
  END;
END;
$$;

ROLLBACK;
