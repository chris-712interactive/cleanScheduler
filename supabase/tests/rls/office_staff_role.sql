-- Office staff role catalog, grants, tenant isolation, and invoice write RLS.
-- Office staff uses the viewer base role, so 0186 still blocks user-scoped
-- invoice writes. App writes use the service role after invoices.manage.
-- The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/office_staff_role.sql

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
  staff_id uuid := gen_random_uuid();
  other_owner_id uuid := gen_random_uuid();
  tenant_a uuid;
  tenant_b uuid;
  office_role_a uuid;
  office_role_b uuid;
  identity_a uuid;
  customer_a uuid;
  invoice_a uuid;
  grant_count integer;
  own_count integer;
  cross_count integer;
  wrote boolean := false;
BEGIN
  IF to_regclass('public.tenant_roles') IS NULL
     OR to_regclass('public.tenant_role_permissions') IS NULL
     OR to_regclass('public.tenant_invoices') IS NULL THEN
    RAISE EXCEPTION 'office staff catalog or invoice table is missing';
  END IF;

  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT SELECT ON TABLE public.tenant_roles TO authenticated;
  GRANT SELECT ON TABLE public.tenant_role_permissions TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_invoices TO authenticated;
  GRANT SELECT ON TABLE public.customers TO authenticated;

  PERFORM pg_temp.insert_auth_user(owner_id, 'rls-os-owner-' || owner_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(staff_id, 'rls-os-staff-' || staff_id || '@example.test');
  PERFORM pg_temp.insert_auth_user(other_owner_id, 'rls-os-other-' || other_owner_id || '@example.test');

  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsosa' || substr(replace(owner_id::text, '-', ''), 1, 12), 'RLS Office Staff A')
  RETURNING id INTO tenant_a;
  INSERT INTO public.tenants (slug, name)
  VALUES ('rlsosb' || substr(replace(owner_id::text, '-', ''), 13, 12), 'RLS Office Staff B')
  RETURNING id INTO tenant_b;

  SELECT id INTO office_role_a
  FROM public.tenant_roles
  WHERE tenant_id = tenant_a AND is_system = true AND slug = 'office-staff';
  SELECT id INTO office_role_b
  FROM public.tenant_roles
  WHERE tenant_id = tenant_b AND is_system = true AND slug = 'office-staff';
  IF office_role_a IS NULL OR office_role_b IS NULL THEN
    RAISE EXCEPTION 'office-staff system role was not seeded';
  END IF;

  SELECT count(*) INTO grant_count
  FROM public.tenant_role_permissions
  WHERE role_id = office_role_a
    AND permission_key in (
      'schedule.view', 'schedule.manage', 'customers.view', 'customers.manage',
      'quotes.view', 'quotes.manage', 'billing.view', 'invoices.manage',
      'messages.view', 'messages.reply', 'team.view'
    );
  IF grant_count IS DISTINCT FROM 11 THEN
    RAISE EXCEPTION 'office-staff grants mismatch (%)', grant_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tenant_role_permissions
    WHERE role_id = office_role_a
      AND permission_key in (
        'billing.manage', 'team.invite', 'team.manage_roles', 'team.manage_members',
        'settings.view', 'settings.operations', 'settings.business',
        'reports.view', 'reports.export'
      )
  ) THEN
    RAISE EXCEPTION 'office-staff received a withheld permission';
  END IF;

  SELECT count(DISTINCT tr.slug) INTO grant_count
  FROM public.tenant_role_permissions trp
  JOIN public.tenant_roles tr ON tr.id = trp.role_id
  WHERE tr.tenant_id = tenant_a
    AND tr.is_system = true
    AND tr.slug in ('owner', 'admin')
    AND trp.permission_key = 'invoices.manage';
  IF grant_count IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'owner or admin is missing invoices.manage (%)', grant_count;
  END IF;

  INSERT INTO public.customer_identities (email, full_name)
  VALUES ('rls-os-customer-a-' || tenant_a || '@example.test', 'RLS Office Customer A')
  RETURNING id INTO identity_a;
  INSERT INTO public.customers (tenant_id, customer_identity_id, status)
  VALUES (tenant_a, identity_a, 'active')
  RETURNING id INTO customer_a;

  INSERT INTO public.tenant_memberships (tenant_id, user_id, role, role_id, is_active)
  VALUES
    (tenant_a, owner_id, 'owner', null, true),
    (tenant_a, staff_id, 'viewer', office_role_a, true),
    (tenant_b, other_owner_id, 'owner', null, true);

  INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, status, amount_cents)
  VALUES (tenant_a, customer_a, 'Office invoice', 'open', 12000)
  RETURNING id INTO invoice_a;

  EXECUTE 'SET LOCAL ROLE authenticated';

  PERFORM pg_temp.act_as(staff_id, 'employee');
  SELECT count(*) INTO own_count FROM public.tenant_roles WHERE tenant_id = tenant_a AND slug = 'office-staff';
  SELECT count(*) INTO cross_count FROM public.tenant_roles WHERE tenant_id = tenant_b;
  IF own_count IS DISTINCT FROM 1 OR cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'office staff role read leaked (own %, other %)', own_count, cross_count;
  END IF;

  SELECT count(*) INTO own_count FROM public.tenant_invoices WHERE tenant_id = tenant_a;
  IF own_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'office staff invoice read missed own rows (%)', own_count;
  END IF;

  BEGIN
    INSERT INTO public.tenant_invoices (tenant_id, customer_id, title, status, amount_cents)
    VALUES (tenant_a, customer_a, 'Staff write', 'open', 5000);
    wrote := true;
  EXCEPTION
    WHEN insufficient_privilege THEN
      wrote := false;
    WHEN OTHERS THEN
      wrote := false;
  END;
  IF wrote THEN
    RAISE EXCEPTION 'office staff inserted an invoice through a user-scoped client';
  END IF;

  PERFORM pg_temp.act_as(other_owner_id, 'employee');
  SELECT count(*) INTO cross_count FROM public.tenant_roles WHERE id = office_role_a;
  IF cross_count IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'other workspace read office-staff role';
  END IF;
END;
$$;

ROLLBACK;
