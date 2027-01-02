-- Platform sales commission RLS.
-- A sales rep reads only their own attribution, ledger, payment, and statement
-- rows. A platform admin reads every row. A tenant user and anon cannot read.
-- Authenticated users cannot insert. The script rolls back.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls/platform_sales_commissions.sql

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
  sales_a uuid := gen_random_uuid();
  sales_b uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  tenant_user uuid := gen_random_uuid();
  tenant_id uuid;
  lead_a uuid;
  lead_b uuid;
  attr_a uuid;
  attr_b uuid;
  pay_a uuid;
  stmt_a uuid;
  stmt_b uuid;
  seen integer;
BEGIN
  PERFORM pg_temp.insert_auth_user(sales_a, 'sales.a.commission@example.test');
  PERFORM pg_temp.insert_auth_user(sales_b, 'sales.b.commission@example.test');
  PERFORM pg_temp.insert_auth_user(admin_id, 'admin.commission@example.test');
  PERFORM pg_temp.insert_auth_user(tenant_user, 'owner.commission@example.test');

  INSERT INTO public.user_profiles (user_id, app_role, display_name)
  VALUES
    (sales_a, 'sales', 'Sales A'),
    (sales_b, 'sales', 'Sales B'),
    (admin_id, 'admin', 'Admin'),
    (tenant_user, 'employee', 'Owner')
  ON CONFLICT (user_id) DO UPDATE
    SET app_role = excluded.app_role,
        display_name = excluded.display_name;

  INSERT INTO public.tenants (name, slug)
  VALUES ('Commission Co', 'commission-co-' || substr(sales_a::text, 1, 8))
  RETURNING id INTO tenant_id;

  INSERT INTO public.platform_sales_leads (business_name, stage, assigned_to_user_id, tenant_id)
  VALUES ('Alpha Clean', 'won', sales_a, tenant_id)
  RETURNING id INTO lead_a;

  SELECT id INTO attr_a
  FROM public.platform_commission_attributions
  WHERE lead_id = lead_a AND rep_user_id = sales_a;
  IF attr_a IS NULL THEN
    RAISE EXCEPTION 'won lead did not lock commission credit for sales A';
  END IF;

  INSERT INTO public.tenants (name, slug)
  VALUES ('Commission Other', 'commission-other-' || substr(sales_b::text, 1, 8))
  RETURNING id INTO tenant_id;

  INSERT INTO public.platform_sales_leads (business_name, stage, assigned_to_user_id, tenant_id)
  VALUES ('Beta Clean', 'won', sales_b, tenant_id)
  RETURNING id INTO lead_b;

  SELECT id INTO attr_b
  FROM public.platform_commission_attributions
  WHERE lead_id = lead_b AND rep_user_id = sales_b;
  IF attr_b IS NULL THEN
    RAISE EXCEPTION 'won lead did not lock commission credit for sales B';
  END IF;

  INSERT INTO public.platform_commission_payments (
    attribution_id, tenant_id, payment_key, amount_paid_cents, paid_at, payable_at
  ) VALUES (
    attr_a, (SELECT a.tenant_id FROM public.platform_commission_attributions a WHERE a.id = attr_a),
    'invoice:in_a', 12900, now(), now() + interval '30 days'
  ) RETURNING id INTO pay_a;

  INSERT INTO public.platform_commission_statements (rep_user_id, period_year, period_month, total_cents)
  VALUES (sales_a, 2027, 1, 3225)
  RETURNING id INTO stmt_a;

  INSERT INTO public.platform_commission_statements (rep_user_id, period_year, period_month, total_cents)
  VALUES (sales_b, 2027, 1, 3225)
  RETURNING id INTO stmt_b;

  INSERT INTO public.platform_commission_ledger (
    attribution_id, payment_id, statement_id, rep_user_id, kind, unique_key,
    amount_cents, earned_at, payable_at, company_name
  ) VALUES (
    attr_a, pay_a, stmt_a, sales_a, 'year_one', 'year_one:invoice:in_a',
    3225, now(), now() + interval '30 days', 'Alpha Clean'
  );

  INSERT INTO public.platform_commission_ledger (
    attribution_id, statement_id, rep_user_id, kind, unique_key,
    amount_cents, earned_at, payable_at, company_name
  ) VALUES (
    attr_b, stmt_b, sales_b, 'year_one', 'year_one:invoice:in_b',
    3225, now(), now() + interval '30 days', 'Beta Clean'
  );

  GRANT USAGE ON SCHEMA public TO authenticated;
  EXECUTE 'SET LOCAL ROLE authenticated';

  PERFORM pg_temp.act_as(sales_a, 'sales');
  SELECT count(*) INTO seen FROM public.platform_commission_ledger;
  IF seen <> 1 THEN
    RAISE EXCEPTION 'sales A should see 1 ledger row, saw %', seen;
  END IF;
  SELECT count(*) INTO seen
  FROM public.platform_commission_ledger
  WHERE company_name IN ('Beta Clean', 'Beta Commission Co');
  IF seen <> 0 THEN
    RAISE EXCEPTION 'sales A saw another rep ledger row';
  END IF;
  SELECT count(*) INTO seen FROM public.platform_commission_statements;
  IF seen <> 1 THEN
    RAISE EXCEPTION 'sales A should see 1 statement, saw %', seen;
  END IF;

  PERFORM pg_temp.act_as(sales_b, 'sales');
  SELECT count(*) INTO seen
  FROM public.platform_commission_ledger
  WHERE company_name IN ('Alpha Clean', 'Alpha Commission Co');
  IF seen <> 0 THEN
    RAISE EXCEPTION 'sales B saw sales A ledger row';
  END IF;

  PERFORM pg_temp.act_as(admin_id, 'admin');
  SELECT count(*) INTO seen
  FROM public.platform_commission_ledger
  WHERE company_name IN ('Alpha Clean', 'Beta Clean');
  IF seen <> 2 THEN
    RAISE EXCEPTION 'admin should see both test ledger rows, saw %', seen;
  END IF;

  PERFORM pg_temp.act_as(tenant_user, 'employee');
  SELECT count(*) INTO seen FROM public.platform_commission_ledger;
  IF seen <> 0 THEN
    RAISE EXCEPTION 'tenant user saw commission rows';
  END IF;

  BEGIN
    INSERT INTO public.platform_commission_ledger (
      attribution_id, rep_user_id, kind, unique_key, amount_cents, earned_at, payable_at
    ) VALUES (
      attr_a, sales_a, 'adjustment', 'adjustment:blocked', 100, now(), now()
    );
    RAISE EXCEPTION 'authenticated insert should fail';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    SELECT count(*) INTO seen FROM public.platform_commission_ledger;
    IF seen <> 0 THEN
      RAISE EXCEPTION 'anon saw commission rows';
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
