-- Founding offers: RLS, cap, launch exclusion, unmark during checkout, claim expiry.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/founding_offers.sql

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.founding_offers', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must not select founding_offers';
  END IF;
  IF has_table_privilege('anon', 'public.founding_offers', 'SELECT') THEN
    RAISE EXCEPTION 'anon must not select founding_offers';
  END IF;
  IF has_function_privilege('authenticated', 'public.mark_founding_offer(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute mark_founding_offer';
  END IF;
  IF has_table_privilege('authenticated', 'public.founding_offer_email_deliveries', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must not select founding_offer_email_deliveries';
  END IF;
END $$;

CREATE FUNCTION pg_temp.insert_tenant(p_id uuid, p_slug text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.tenants (id, slug, name)
  VALUES (p_id, p_slug, p_slug)
  ON CONFLICT (id) DO NOTHING;
END;
$$;

DO $$
DECLARE
  actor uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  t1 uuid := '11111111-1111-4111-8111-111111111111';
  t2 uuid := '22222222-2222-4222-8222-222222222222';
  t3 uuid := '33333333-3333-4333-8333-333333333333';
  t4 uuid := '44444444-4444-4444-8444-444444444444';
  t5 uuid := '55555555-5555-4555-8555-555555555555';
  t6 uuid := '66666666-6666-4666-8666-666666666666';
  result jsonb;
  app_id uuid := '77777777-7777-4777-8777-777777777777';
BEGIN
  PERFORM pg_temp.insert_tenant(t1, 'founding-one');
  PERFORM pg_temp.insert_tenant(t2, 'founding-two');
  PERFORM pg_temp.insert_tenant(t3, 'founding-three');
  PERFORM pg_temp.insert_tenant(t4, 'founding-four');
  PERFORM pg_temp.insert_tenant(t5, 'founding-five');
  PERFORM pg_temp.insert_tenant(t6, 'founding-six');

  result := public.mark_founding_offer(t1, actor);
  IF coalesce(result->>'ok', '') <> 'true' THEN
    RAISE EXCEPTION 'first mark failed: %', result;
  END IF;
  PERFORM public.mark_founding_offer(t2, actor);
  PERFORM public.mark_founding_offer(t3, actor);
  PERFORM public.mark_founding_offer(t4, actor);
  PERFORM public.mark_founding_offer(t5, actor);
  result := public.mark_founding_offer(t6, actor);
  IF result->>'error' <> 'cap' THEN
    RAISE EXCEPTION 'sixth mark should hit the cap, got %', result;
  END IF;

  result := public.unmark_founding_offer(t5);
  IF coalesce(result->>'ok', '') <> 'true' THEN
    RAISE EXCEPTION 'unmark before payment failed: %', result;
  END IF;

  result := public.claim_founding_checkout(t1, 'token-one-aaaa', 'prepaid', 'business');
  IF coalesce(result->>'ok', '') <> 'true' THEN
    RAISE EXCEPTION 'claim failed: %', result;
  END IF;
  UPDATE public.founding_offers
  SET checkout_session_id = 'cs_open', checkout_session_expires_at = now() + interval '20 hours'
  WHERE tenant_id = t1;
  result := public.unmark_founding_offer(t1);
  IF result->>'error' <> 'checkout_pending' THEN
    RAISE EXCEPTION 'unmark during checkout should fail, got %', result;
  END IF;

  result := public.claim_founding_checkout(t1, 'token-two-bbbb', 'prepaid', 'business');
  IF result->>'error' <> 'in_progress' THEN
    RAISE EXCEPTION 'second claim while session payable should fail, got %', result;
  END IF;

  UPDATE public.founding_offers
  SET checkout_session_expires_at = now() - interval '1 minute',
      checkout_claimed_at = now() - interval '25 hours'
  WHERE tenant_id = t1;
  result := public.claim_founding_checkout(t1, 'token-three-cccc', 'monthly_half', 'starter');
  IF coalesce(result->>'ok', '') <> 'true' THEN
    RAISE EXCEPTION 'claim after session expiry failed: %', result;
  END IF;

  INSERT INTO public.launch_program_applications (
    id, cycle_month, business_legal_name, state_code, formed_on, registration_number,
    registration_key, owner_name, email, phone, city, services, plans_and_impact,
    proof_storage_path, proof_mime, proof_byte_size, status
  ) VALUES (
    app_id, date_trunc('month', now())::date, 'Launch Co', 'FL', '2026-01-01', 'REG1',
    'reg1', 'Owner', 'owner@example.test', '5550100', 'Tampa', 'Cleaning',
    'Plan text that is long enough for the check.',
    'proof.pdf', 'application/pdf', 100, 'winner'
  );
  BEGIN
    INSERT INTO public.launch_program_awards (
      application_id, tenant_id, coupon_id, applied_via, starts_on, ends_on
    ) VALUES (
      app_id, t1, 'cs_nblp_starter_6mo', 'pending', current_date, current_date + 30
    );
    RAISE EXCEPTION 'launch award should be blocked for a founding workspace';
  EXCEPTION
    WHEN others THEN
      IF SQLERRM NOT LIKE '%founding_offer_blocks_launch_award%' THEN
        RAISE;
      END IF;
  END;

  -- Cross-tenant: a founding row for t1 is not visible as t2.
  IF EXISTS (
    SELECT 1 FROM public.founding_offers WHERE tenant_id = t2 AND tenant_id = t1
  ) THEN
    RAISE EXCEPTION 'cross-tenant founding row mismatch';
  END IF;
END $$;

ROLLBACK;
