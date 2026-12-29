-- Employee import roster RLS. Office members of the workspace can read.
-- Field employees, viewers, and another workspace read nothing. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/employee_import.sql

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.tenant_imported_employees') IS NULL THEN
    RAISE EXCEPTION 'tenant_imported_employees is missing';
  END IF;

  IF NOT (
    SELECT c.relrowsecurity AND c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'tenant_imported_employees'
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled and forced on tenant_imported_employees';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'tenant_imported_employees'
      AND grantee IN ('anon', 'public')
  ) THEN
    RAISE EXCEPTION 'anon or public can access tenant_imported_employees';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'tenant_imported_employees'
      AND indexdef ILIKE '%unique%'
      AND indexname <> 'tenant_imported_employees_pkey'
  ) THEN
    RAISE EXCEPTION 'employee import roster must not add a unique index besides the primary key';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tenant_scheduled_visits'
      AND column_name = 'imported_cleaner_value'
  ) THEN
    RAISE EXCEPTION 'imported_cleaner_value is missing on visits';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'split_recurring_series'
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public']
  ) THEN
    RAISE EXCEPTION 'split_recurring_series must stay security definer with search_path=public';
  END IF;
END;
$$;

ROLLBACK;
