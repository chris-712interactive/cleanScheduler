-- Founding card safeguards: RLS, grants, amount limits, reuse, restore.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/founding_card_safeguards.sql

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.founding_card_controls', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must not select founding_card_controls';
  END IF;
  IF has_table_privilege('anon', 'public.founding_card_events', 'SELECT') THEN
    RAISE EXCEPTION 'anon must not select founding_card_events';
  END IF;
  IF has_function_privilege(
    'authenticated',
    'public.reserve_founding_card_payment(uuid, text, integer, uuid, text, boolean, text, text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'authenticated must not execute reserve_founding_card_payment';
  END IF;
  IF has_function_privilege(
    'authenticated',
    'public.restore_founding_card_payments(uuid, uuid)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'authenticated must not execute restore_founding_card_payments';
  END IF;
END $$;

DO $$
DECLARE
  actor uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa88';
  tenant uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccc88';
  reserved jsonb;
  refused jsonb;
BEGIN
  INSERT INTO public.tenants (id, slug, name)
  VALUES (tenant, 'founding-card-rls', 'founding-card-rls')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.founding_offers (tenant_id, marked_by, status)
  VALUES (tenant, actor, 'marked')
  ON CONFLICT (tenant_id) DO NOTHING;

  PERFORM public.set_founding_card_verification(tenant, actor, 'sunbiz', 'checked');
  PERFORM public.set_founding_card_switch(tenant, actor, true);

  reserved := public.reserve_founding_card_payment(
    tenant, 'attempt-1', 2000, null, null, true, 'charge', null
  );
  IF reserved->>'ok' <> 'true' THEN
    RAISE EXCEPTION 'expected $20 reservation to succeed: %', reserved;
  END IF;

  reserved := public.reserve_founding_card_payment(
    tenant, 'attempt-1', 2000, null, null, true, 'charge', null
  );
  IF reserved->>'reused' <> 'true' THEN
    RAISE EXCEPTION 'expected reused reservation: %', reserved;
  END IF;

  refused := public.reserve_founding_card_payment(
    tenant, 'attempt-low', 1999, null, null, true, 'charge', null
  );
  IF refused->>'error' <> 'amount_low' THEN
    RAISE EXCEPTION 'expected amount_low: %', refused;
  END IF;

  refused := public.reserve_founding_card_payment(
    tenant, 'attempt-high', 50001, null, null, true, 'charge', null
  );
  IF refused->>'error' <> 'amount_high' THEN
    RAISE EXCEPTION 'expected amount_high: %', refused;
  END IF;

  PERFORM public.pause_founding_card_payments(tenant, 'dispute', true);
  refused := public.reserve_founding_card_payment(
    tenant, 'attempt-paused', 2000, null, null, true, 'charge', null
  );
  IF refused->>'error' <> 'paused' THEN
    RAISE EXCEPTION 'expected paused: %', refused;
  END IF;

  reserved := public.restore_founding_card_payments(tenant, actor);
  IF reserved->>'ok' <> 'true' THEN
    RAISE EXCEPTION 'expected restore to succeed: %', reserved;
  END IF;
END $$;

ROLLBACK;
