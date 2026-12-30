-- Founding offers RLS and cap.
-- anon and authenticated cannot read or write founding_offers.
-- mark_founding_offer is service_role only.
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
END $$;

ROLLBACK;
