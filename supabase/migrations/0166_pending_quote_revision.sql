-- Pending quote edits create a new version and supersede the prior customer link.
-- Apply by hand after 0165. Do not apply this file from an agent.

-- One version number per quote group. Existing rows already use this pair as a lookup.
create unique index if not exists tenant_quotes_quote_group_version_uidx
  on public.tenant_quotes (quote_group_id, version_number);

-- Supersede links stay inside the same workspace and quote group.
create or replace function public.tenant_quotes_enforce_supersede_scope()
returns trigger
language plpgsql
as $$
declare
  linked record;
begin
  if new.supersedes_quote_id is not null then
    select q.tenant_id, q.quote_group_id
      into linked
    from public.tenant_quotes q
    where q.id = new.supersedes_quote_id;
    if linked.tenant_id is null then
      raise exception 'QUOTE_SUPERSEDE_NOT_FOUND';
    end if;
    if linked.tenant_id is distinct from new.tenant_id
       or linked.quote_group_id is distinct from new.quote_group_id then
      raise exception 'QUOTE_SUPERSEDE_SCOPE';
    end if;
  end if;

  if new.superseded_by_quote_id is not null then
    select q.tenant_id, q.quote_group_id
      into linked
    from public.tenant_quotes q
    where q.id = new.superseded_by_quote_id;
    if linked.tenant_id is null then
      raise exception 'QUOTE_SUPERSEDE_NOT_FOUND';
    end if;
    if linked.tenant_id is distinct from new.tenant_id
       or linked.quote_group_id is distinct from new.quote_group_id then
      raise exception 'QUOTE_SUPERSEDE_SCOPE';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists tenant_quotes_06_supersede_scope on public.tenant_quotes;
create trigger tenant_quotes_06_supersede_scope
before insert or update of supersedes_quote_id, superseded_by_quote_id, tenant_id, quote_group_id
on public.tenant_quotes
for each row execute procedure public.tenant_quotes_enforce_supersede_scope();

-- A superseded quote cannot be accepted or declined, including a direct status write.
create or replace function public.tenant_quotes_reject_superseded_response()
returns trigger
language plpgsql
as $$
begin
  if old.superseded_by_quote_id is not null
     and new.status is distinct from old.status
     and new.status in (
       'accepted'::public.quote_status,
       'declined'::public.quote_status
     ) then
    raise exception 'QUOTE_SUPERSEDED';
  end if;
  return new;
end;
$$;

drop trigger if exists tenant_quotes_07_reject_superseded_response on public.tenant_quotes;
create trigger tenant_quotes_07_reject_superseded_response
before update of status on public.tenant_quotes
for each row execute procedure public.tenant_quotes_reject_superseded_response();

-- Keep a replaced pending quote from flipping to expired and hiding the superseded state.
create or replace function public.expire_sent_quotes_past_valid_until()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  update public.tenant_quotes q
  set status = 'expired'::public.quote_status
  where q.status = 'sent'::public.quote_status
    and q.valid_until is not null
    and q.valid_until < (timezone('utc', now()))
    and not q.is_locked
    and q.superseded_by_quote_id is null;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Latest save RPC body from 0123, plus a superseded guard.
create or replace function public.tenant_quote_save_with_line_items(
  p_quote_id uuid,
  p_tenant_id uuid,
  p_title text,
  p_status public.quote_status,
  p_customer_id uuid,
  p_property_id uuid,
  p_amount_cents bigint,
  p_notes text,
  p_valid_until timestamptz,
  p_tax_mode public.quote_tax_mode,
  p_tax_rate_bps int,
  p_quote_discount_kind public.quote_discount_kind,
  p_quote_discount_value bigint,
  p_line_items jsonb,
  p_job_type public.customer_property_kind default null,
  p_scope_snapshot jsonb default null,
  p_property_snapshot jsonb default null,
  p_internal_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  rec record;
  ord int := 0;
  stage_id uuid;
begin
  if exists (
    select 1
    from public.tenant_quotes q
    where q.id = p_quote_id
      and q.tenant_id = p_tenant_id
      and q.is_locked
  ) then
    raise exception 'QUOTE_LOCKED';
  end if;

  if exists (
    select 1
    from public.tenant_quotes q
    where q.id = p_quote_id
      and q.tenant_id = p_tenant_id
      and q.superseded_by_quote_id is not null
  ) then
    raise exception 'QUOTE_SUPERSEDED';
  end if;

  if not exists (
    select 1 from public.tenant_quotes q where q.id = p_quote_id and q.tenant_id = p_tenant_id
  ) then
    raise exception 'QUOTE_NOT_FOUND';
  end if;

  stage_id := public.resolve_quote_pipeline_stage_id(p_tenant_id, p_status);

  delete from public.tenant_quote_line_items where quote_id = p_quote_id;

  for rec in
    select t.value as doc
    from jsonb_array_elements(coalesce(p_line_items, '[]'::jsonb)) as t(value)
  loop
    insert into public.tenant_quote_line_items (
      quote_id,
      sort_order,
      service_label,
      display_title,
      frequency,
      frequency_detail,
      amount_cents,
      line_discount_kind,
      line_discount_value,
      pricing_method,
      estimated_hours,
      auto_schedule_on_accept,
      auto_schedule_visit_count,
      service_template_id,
      sqft_rate_cents,
      billable_sqft,
      bid_visits,
      bid_period,
      production_sqft_per_hour
    )
    values (
      p_quote_id,
      coalesce((rec.doc->>'sort_order')::int, ord),
      trim(rec.doc->>'service_label'),
      nullif(trim(rec.doc->>'display_title'), ''),
      coalesce(
        (rec.doc->>'frequency')::public.quote_line_frequency,
        'one_time'::public.quote_line_frequency
      ),
      nullif(trim(rec.doc->>'frequency_detail'), ''),
      (rec.doc->>'amount_cents')::bigint,
      coalesce(
        (rec.doc->>'line_discount_kind')::public.quote_line_discount_kind,
        'none'::public.quote_line_discount_kind
      ),
      coalesce((rec.doc->>'line_discount_value')::bigint, 0),
      coalesce(
        (rec.doc->>'pricing_method')::public.quote_line_pricing_method,
        'flat'::public.quote_line_pricing_method
      ),
      nullif(rec.doc->>'estimated_hours', '')::numeric,
      coalesce((rec.doc->>'auto_schedule_on_accept')::boolean, false),
      nullif(rec.doc->>'auto_schedule_visit_count', '')::int,
      nullif(rec.doc->>'service_template_id', '')::uuid,
      nullif(rec.doc->>'sqft_rate_cents', '')::bigint,
      nullif(rec.doc->>'billable_sqft', '')::int,
      nullif(rec.doc->>'bid_visits', '')::numeric,
      coalesce(nullif(rec.doc->>'bid_period', ''), 'visit'),
      nullif(rec.doc->>'production_sqft_per_hour', '')::numeric
    );
    ord := ord + 1;
  end loop;

  update public.tenant_quotes
  set
    title = p_title,
    status = p_status,
    pipeline_stage_id = stage_id,
    customer_id = p_customer_id,
    property_id = p_property_id,
    amount_cents = p_amount_cents,
    notes = p_notes,
    valid_until = p_valid_until,
    tax_mode = p_tax_mode,
    tax_rate_bps = p_tax_rate_bps,
    quote_discount_kind = p_quote_discount_kind,
    quote_discount_value = p_quote_discount_value,
    job_type = p_job_type,
    scope_snapshot = coalesce(p_scope_snapshot, '{}'::jsonb),
    property_snapshot = coalesce(p_property_snapshot, '{}'::jsonb),
    internal_notes = nullif(trim(p_internal_notes), '')
  where id = p_quote_id
    and tenant_id = p_tenant_id;
end;
$$;
