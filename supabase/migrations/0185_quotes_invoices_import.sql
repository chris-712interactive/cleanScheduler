-- =============================================================================
-- 0185_quotes_invoices_import.sql
-- =============================================================================
-- Imported quote and invoice markers, historical imported payments, reminder
-- opt-in, QuickBooks exclusion, and one transactional import function.
--
-- Existing quote, invoice, payment, reminder, QuickBooks, and report flows keep
-- working if this file is applied before the app code, or if the app deploys
-- first. New columns are nullable or defaulted. Import fails closed until this
-- file is applied.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop function if exists public.import_tenant_quotes_invoices(uuid, text, text, uuid, jsonb);
--   drop trigger if exists tenant_quotes_copy_imported_markers on public.tenant_quotes;
--   drop function if exists public.tenant_quotes_copy_imported_markers();
--   drop index if exists public.tenant_quotes_imported_uidx;
--   drop index if exists public.tenant_invoices_imported_uidx;
--   alter table public.tenant_invoice_payments drop column if exists is_imported_payment;
--   alter table public.tenant_invoices
--     drop column if exists imported_reminders_enabled,
--     drop column if exists imported_discount_cents,
--     drop column if exists imported_tax_cents,
--     drop column if exists imported_at,
--     drop column if exists imported_source,
--     drop column if exists imported_invoice_id;
--   alter table public.tenant_quotes
--     drop column if exists imported_discount_cents,
--     drop column if exists imported_tax_cents,
--     drop column if exists imported_at,
--     drop column if exists imported_source,
--     drop column if exists imported_quote_id;
--   -- restore quickbooks_enqueue_invoice, quickbooks_enqueue_payment, and
--   -- enqueue_quickbooks_backfill from 0152_quickbooks_sync.sql

alter table public.tenant_quotes
  add column if not exists imported_quote_id text,
  add column if not exists imported_source text,
  add column if not exists imported_at timestamptz,
  add column if not exists imported_tax_cents integer,
  add column if not exists imported_discount_cents integer;

alter table public.tenant_invoices
  add column if not exists imported_invoice_id text,
  add column if not exists imported_source text,
  add column if not exists imported_at timestamptz,
  add column if not exists imported_tax_cents integer,
  add column if not exists imported_discount_cents integer,
  add column if not exists imported_reminders_enabled boolean not null default false;

alter table public.tenant_invoice_payments
  add column if not exists is_imported_payment boolean not null default false;

comment on column public.tenant_quotes.imported_quote_id is
  'Previous-system quote number or id. Unique per workspace and source on the original imported version.';

comment on column public.tenant_invoices.imported_invoice_id is
  'Previous-system invoice number or id, kept as text including leading zeros.';

comment on column public.tenant_invoices.imported_reminders_enabled is
  'Imported invoices stay out of automatic overdue reminders until an owner or admin turns this on.';

comment on column public.tenant_invoice_payments.is_imported_payment is
  'Historical payment recorded by quote and invoice import. Cash reports skip these rows.';

create unique index if not exists tenant_quotes_imported_uidx
  on public.tenant_quotes (tenant_id, imported_source, imported_quote_id)
  where imported_quote_id is not null
    and imported_source is not null
    and supersedes_quote_id is null;

create unique index if not exists tenant_invoices_imported_uidx
  on public.tenant_invoices (tenant_id, imported_source, imported_invoice_id)
  where imported_invoice_id is not null
    and imported_source is not null;

create or replace function public.tenant_quotes_copy_imported_markers()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  prior public.tenant_quotes%rowtype;
begin
  if new.supersedes_quote_id is null then
    return new;
  end if;
  select * into prior
  from public.tenant_quotes
  where id = new.supersedes_quote_id
    and tenant_id = new.tenant_id;
  if not found then
    return new;
  end if;
  new.imported_quote_id := coalesce(new.imported_quote_id, prior.imported_quote_id);
  new.imported_source := coalesce(new.imported_source, prior.imported_source);
  new.imported_at := coalesce(new.imported_at, prior.imported_at);
  new.imported_tax_cents := coalesce(new.imported_tax_cents, prior.imported_tax_cents);
  new.imported_discount_cents := coalesce(new.imported_discount_cents, prior.imported_discount_cents);
  return new;
end;
$$;

drop trigger if exists tenant_quotes_copy_imported_markers on public.tenant_quotes;
create trigger tenant_quotes_copy_imported_markers
before insert on public.tenant_quotes
for each row execute procedure public.tenant_quotes_copy_imported_markers();

create or replace function public.quickbooks_enqueue_invoice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cents integer;
begin
  if new.imported_invoice_id is not null then
    return new;
  end if;
  if new.status = 'draft' and not exists (
    select 1
    from public.tenant_quickbooks_record_links l
    where l.tenant_id = new.tenant_id
      and l.local_type = 'invoice'
      and l.local_id = new.id
  ) then
    return new;
  end if;
  cents := case when new.status = 'void' then 0 else new.amount_cents end;
  perform public.enqueue_quickbooks_record_link(new.tenant_id, 'invoice', new.id, cents);
  return new;
end;
$$;

create or replace function public.quickbooks_enqueue_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cents integer;
  imported_invoice text;
begin
  if new.is_imported_payment then
    return new;
  end if;
  select i.imported_invoice_id into imported_invoice
  from public.tenant_invoices i
  where i.id = new.invoice_id
    and i.tenant_id = new.tenant_id;
  if imported_invoice is not null then
    return new;
  end if;
  cents := case when new.bounced_at is not null then 0 else new.amount_cents end;
  perform public.enqueue_quickbooks_record_link(new.tenant_id, 'payment', new.id, cents);
  return new;
end;
$$;

create or replace function public.enqueue_quickbooks_backfill(p_tenant uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted integer := 0;
  batch integer := 0;
begin
  if p_tenant is null or not exists (
    select 1
    from public.tenant_quickbooks_connections c
    where c.tenant_id = p_tenant
      and c.disconnected_at is null
  ) then
    return 0;
  end if;

  insert into public.tenant_quickbooks_record_links (
    tenant_id, local_type, local_id, qbo_type, external_key, status,
    local_total_cents, dirty_at, next_attempt_at, attempt_count
  )
  select
    c.tenant_id,
    'customer',
    c.id,
    'Customer',
    'CSC' || substr(replace(c.id::text, '-', ''), 1, 17),
    'pending',
    null,
    now(),
    now(),
    0
  from public.customers c
  where c.tenant_id = p_tenant
  on conflict (tenant_id, local_type, local_id) do update
    set status = 'pending',
        dirty_at = now(),
        next_attempt_at = now(),
        attempt_count = 0,
        sync_claimed_at = null,
        last_error = null,
        updated_at = now();
  get diagnostics batch = row_count;
  inserted := batch;

  insert into public.tenant_quickbooks_record_links (
    tenant_id, local_type, local_id, qbo_type, external_key, status,
    local_total_cents, dirty_at, next_attempt_at, attempt_count
  )
  select
    i.tenant_id,
    'invoice',
    i.id,
    'Invoice',
    'CSI' || substr(replace(i.id::text, '-', ''), 1, 17),
    'pending',
    case when i.status = 'void' then 0 else i.amount_cents end,
    now(),
    now(),
    0
  from public.tenant_invoices i
  where i.tenant_id = p_tenant
    and i.status <> 'draft'
    and i.imported_invoice_id is null
  on conflict (tenant_id, local_type, local_id) do update
    set status = 'pending',
        local_total_cents = excluded.local_total_cents,
        dirty_at = now(),
        next_attempt_at = now(),
        attempt_count = 0,
        sync_claimed_at = null,
        last_error = null,
        updated_at = now();
  get diagnostics batch = row_count;
  inserted := inserted + batch;

  insert into public.tenant_quickbooks_record_links (
    tenant_id, local_type, local_id, qbo_type, external_key, status,
    local_total_cents, dirty_at, next_attempt_at, attempt_count
  )
  select
    p.tenant_id,
    'payment',
    p.id,
    case when p.bounced_at is null and p.amount_cents < 0 then 'RefundReceipt' else 'Payment' end,
    'CSP' || substr(replace(p.id::text, '-', ''), 1, 17),
    'pending',
    case when p.bounced_at is not null then 0 else p.amount_cents end,
    now(),
    now(),
    0
  from public.tenant_invoice_payments p
  join public.tenant_invoices i
    on i.id = p.invoice_id
   and i.tenant_id = p.tenant_id
  where p.tenant_id = p_tenant
    and p.is_imported_payment = false
    and i.imported_invoice_id is null
  on conflict (tenant_id, local_type, local_id) do update
    set status = 'pending',
        local_total_cents = excluded.local_total_cents,
        qbo_type = case
          when tenant_quickbooks_record_links.qbo_id is null then excluded.qbo_type
          else tenant_quickbooks_record_links.qbo_type
        end,
        dirty_at = now(),
        next_attempt_at = now(),
        attempt_count = 0,
        sync_claimed_at = null,
        last_error = null,
        updated_at = now();
  get diagnostics batch = row_count;
  inserted := inserted + batch;

  return inserted;
end;
$$;

comment on function public.enqueue_quickbooks_backfill(uuid) is
  'Queues current customers, non-draft native invoices, and payments on those invoices after QuickBooks is connected. Imported invoices and every payment on them stay out. Service role only. Does not clear an existing QuickBooks id.';

create or replace function public.import_tenant_quotes_invoices(
  p_tenant_id uuid,
  p_kind text,
  p_source text,
  p_actor uuid,
  p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
  v_source text;
  v_row jsonb;
  v_results jsonb := '[]'::jsonb;
  v_created integer := 0;
  v_skipped integer := 0;
  v_imported_id text;
  v_customer_id uuid;
  v_property_id uuid;
  v_title text;
  v_status text;
  v_amount integer;
  v_paid integer;
  v_due timestamptz;
  v_created_at timestamptz;
  v_valid_until timestamptz;
  v_tax integer;
  v_discount integer;
  v_line_label text;
  v_line_items jsonb;
  v_existing_id uuid;
  v_existing_amount integer;
  v_existing_paid integer;
  v_quote_id uuid;
  v_invoice_id uuid;
  v_stage uuid;
begin
  v_kind := lower(btrim(coalesce(p_kind, '')));
  v_source := lower(btrim(coalesce(p_source, '')));
  if v_kind not in ('quote', 'invoice') then
    raise exception 'Import kind must be quote or invoice.';
  end if;
  if v_source not in ('jobber', 'housecall', 'generic') then
    raise exception 'Import source is not supported.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Import rows must be a list.';
  end if;
  if jsonb_array_length(p_rows) > 500 then
    raise exception 'Each import batch is limited to 500 documents.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text, 185));

  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_imported_id := nullif(btrim(coalesce(v_row->>'imported_id', '')), '');
    v_title := nullif(btrim(coalesce(v_row->>'title', '')), '');
    v_status := lower(btrim(coalesce(v_row->>'status', '')));
    v_amount := nullif(v_row->>'amount_cents', '')::integer;
    v_paid := coalesce(nullif(v_row->>'paid_cents', '')::integer, 0);
    v_tax := nullif(v_row->>'tax_cents', '')::integer;
    v_discount := nullif(v_row->>'discount_cents', '')::integer;
    v_line_label := coalesce(nullif(btrim(coalesce(v_row->>'line_label', '')), ''), case when v_kind = 'quote' then 'Imported quote' else 'Imported invoice' end);
    v_line_items := v_row->'line_items';
    v_property_id := null;
    v_existing_id := null;

    begin
      v_customer_id := (v_row->>'customer_id')::uuid;
    exception
      when others then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'error',
          'reason', 'Customer is not valid.'
        ));
        continue;
    end;

    if v_row->>'property_id' is not null and btrim(v_row->>'property_id') <> '' then
      begin
        v_property_id := (v_row->>'property_id')::uuid;
      exception
        when others then
          v_skipped := v_skipped + 1;
          v_results := v_results || jsonb_build_array(jsonb_build_object(
            'source_row', v_row->>'source_row',
            'status', 'error',
            'reason', 'Property is not valid.'
          ));
          continue;
      end;
    end if;

    begin
      v_created_at := coalesce(nullif(v_row->>'created_at', '')::timestamptz, now());
    exception
      when others then
        v_created_at := now();
    end;
    begin
      v_valid_until := nullif(v_row->>'valid_until', '')::timestamptz;
    exception
      when others then
        v_valid_until := null;
    end;
    begin
      v_due := nullif(v_row->>'due_date', '')::timestamptz;
    exception
      when others then
        v_due := null;
    end;

    if v_imported_id is null then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'skipped',
        'reason', 'A previous-system number or id is required.'
      ));
      continue;
    end if;

    if not exists (
      select 1 from public.customers c
      where c.id = v_customer_id
        and c.tenant_id = p_tenant_id
        and c.status = 'active'
    ) then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'skipped',
        'reason', 'That customer is not an active customer in this workspace.'
      ));
      continue;
    end if;

    if v_property_id is not null and not exists (
      select 1 from public.tenant_customer_properties p
      where p.id = v_property_id
        and p.tenant_id = p_tenant_id
        and p.customer_id = v_customer_id
    ) then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'skipped',
        'reason', 'That property does not belong to this customer in this workspace.'
      ));
      continue;
    end if;

    if v_amount is null or v_amount <= 0 then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'skipped',
        'reason', 'Total must be greater than zero.'
      ));
      continue;
    end if;

    if v_kind = 'quote' then
      if v_status not in ('draft', 'sent') then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', 'Imported quotes must be draft or sent.'
        ));
        continue;
      end if;

      select q.id, q.amount_cents
        into v_existing_id, v_existing_amount
      from public.tenant_quotes q
      where q.tenant_id = p_tenant_id
        and q.imported_source = v_source
        and q.imported_quote_id = v_imported_id
      order by q.version_number desc
      limit 1;

      if v_existing_id is not null then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', case
            when v_existing_amount is distinct from v_amount
              then 'That imported quote is already in this workspace. The saved total differs from this file.'
            else 'That imported quote is already in this workspace.'
          end
        ));
        continue;
      end if;

      v_stage := public.resolve_quote_pipeline_stage_id(p_tenant_id, v_status::public.quote_status);
      insert into public.tenant_quotes (
        tenant_id, customer_id, property_id, title, status, amount_cents, currency,
        tax_mode, tax_rate_bps, quote_discount_kind, quote_discount_value,
        valid_until, pipeline_stage_id, created_at,
        imported_quote_id, imported_source, imported_at,
        imported_tax_cents, imported_discount_cents
      ) values (
        p_tenant_id, v_customer_id, v_property_id,
        coalesce(v_title, 'Imported quote'),
        v_status::public.quote_status,
        v_amount, 'USD',
        'none', 0, 'none', 0,
        v_valid_until, v_stage, v_created_at,
        v_imported_id, v_source, now(),
        v_tax, v_discount
      )
      returning id into v_quote_id;

      insert into public.tenant_quote_line_items (
        quote_id, tenant_id, sort_order, service_label, display_title,
        frequency, amount_cents, auto_schedule_on_accept, auto_schedule_visit_count
      ) values (
        v_quote_id, p_tenant_id, 0, v_line_label, v_line_label,
        'one_time', v_amount, false, null
      );

      v_created := v_created + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'created',
        'id', v_quote_id
      ));
    else
      if v_paid < 0 or v_paid >= v_amount then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', 'Imported invoices need a remaining balance greater than zero.'
        ));
        continue;
      end if;
      if v_due is null then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', 'Imported invoices need a due date.'
        ));
        continue;
      end if;

      select i.id, i.amount_cents, i.amount_paid_cents
        into v_existing_id, v_existing_amount, v_existing_paid
      from public.tenant_invoices i
      where i.tenant_id = p_tenant_id
        and i.imported_source = v_source
        and i.imported_invoice_id = v_imported_id
      limit 1;

      if v_existing_id is not null then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', case
            when v_existing_amount is distinct from v_amount
              or v_existing_paid is distinct from v_paid
              then 'That imported invoice is already in this workspace. The saved balance differs from this file.'
            else 'That imported invoice is already in this workspace.'
          end
        ));
        continue;
      end if;

      insert into public.tenant_invoices (
        tenant_id, customer_id, property_id, title, status, currency,
        amount_cents, amount_paid_cents, due_date, source, created_at,
        line_items, imported_invoice_id, imported_source, imported_at,
        imported_tax_cents, imported_discount_cents, imported_reminders_enabled
      ) values (
        p_tenant_id, v_customer_id, v_property_id,
        coalesce(v_title, 'Imported invoice'),
        'open', 'usd',
        v_amount, 0, v_due, 'manual', v_created_at,
        v_line_items, v_imported_id, v_source, now(),
        v_tax, v_discount, false
      )
      returning id into v_invoice_id;

      if v_paid > 0 then
        insert into public.tenant_invoice_payments (
          tenant_id, invoice_id, amount_cents, method, notes,
          recorded_via, is_imported_payment, recorded_at
        ) values (
          p_tenant_id, v_invoice_id, v_paid, 'other',
          'Imported historical payment',
          'manual', true, v_created_at
        );
      end if;

      v_created := v_created + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'created',
        'id', v_invoice_id
      ));
    end if;
  end loop;

  if p_actor is not null then
    insert into public.audit_log_entries (actor_user_id, action, target_tenant_id, payload)
    values (
      p_actor,
      'billing_import',
      p_tenant_id,
      jsonb_build_object(
        'kind', v_kind,
        'source', v_source,
        'created', v_created,
        'skipped', v_skipped
      )
    );
  end if;

  return jsonb_build_object(
    'created', v_created,
    'skipped', v_skipped,
    'rows', v_results
  );
end;
$$;

revoke all on function public.import_tenant_quotes_invoices(uuid, text, text, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_tenant_quotes_invoices(uuid, text, text, uuid, jsonb)
  to service_role;

revoke all on function public.tenant_quotes_copy_imported_markers() from public, anon, authenticated;
grant execute on function public.tenant_quotes_copy_imported_markers() to service_role;

revoke execute on function public.quickbooks_enqueue_invoice() from public, anon, authenticated;
grant execute on function public.quickbooks_enqueue_invoice() to service_role;
revoke execute on function public.quickbooks_enqueue_payment() from public, anon, authenticated;
grant execute on function public.quickbooks_enqueue_payment() to service_role;
revoke all on function public.enqueue_quickbooks_backfill(uuid) from public, anon, authenticated;
grant execute on function public.enqueue_quickbooks_backfill(uuid) to service_role;

comment on function public.import_tenant_quotes_invoices(uuid, text, text, uuid, jsonb) is
  'Imports selected open quotes or unpaid invoices for one workspace. Locks the workspace, verifies customers and properties, rechecks duplicates, and writes each document with its line and historical payment. Does not send email, SMS, webhooks, Stripe, or QuickBooks.';
