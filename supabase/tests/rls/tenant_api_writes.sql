-- tenant_api_write_requests is service-role only, with RLS forced.
-- tenant_api_keys.allow_writes defaults to false.

DO $$
DECLARE
  forced boolean;
  default_writes boolean;
BEGIN
  IF to_regclass('public.tenant_api_write_requests') IS NULL THEN
    RAISE EXCEPTION 'tenant_api_write_requests is missing';
  END IF;

  SELECT c.relrowsecurity AND c.relforcerowsecurity INTO forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'tenant_api_write_requests';
  IF NOT forced THEN
    RAISE EXCEPTION 'tenant_api_write_requests must enable and force row level security';
  END IF;

  IF has_table_privilege('anon', 'public.tenant_api_write_requests', 'SELECT')
    OR has_table_privilege('authenticated', 'public.tenant_api_write_requests', 'SELECT')
    OR has_table_privilege('authenticated', 'public.tenant_api_write_requests', 'INSERT') THEN
    RAISE EXCEPTION 'tenant_api_write_requests is visible to anon or authenticated';
  END IF;

  SELECT (column_default = 'false') INTO default_writes
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'tenant_api_keys'
    AND column_name = 'allow_writes';
  IF default_writes IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'tenant_api_keys.allow_writes must default to false';
  END IF;
END $$;
