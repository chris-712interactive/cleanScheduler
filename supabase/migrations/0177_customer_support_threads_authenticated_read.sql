-- =============================================================================
-- 0177_customer_support_threads_authenticated_read.sql
-- =============================================================================
-- Customer portal users read their own support threads under RLS
-- (`customer_support_threads_customer_rw` / `customer_support_messages_customer_rw`).
-- Migration 0013 granted those tables to service_role only, so PostgREST
-- returned "permission denied for table customer_support_threads" for an
-- authenticated customer. This grant lets the existing SELECT policies run.
-- Inserts, updates, and deletes stay on the service role after the app checks
-- the signed-in customer's linked records.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.

revoke all on table public.customer_support_threads from anon;
revoke all on table public.customer_support_messages from anon;

grant select on table public.customer_support_threads to authenticated;
grant select on table public.customer_support_messages to authenticated;
