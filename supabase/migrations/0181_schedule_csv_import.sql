-- =============================================================================
-- 0181_schedule_csv_import.sql
-- =============================================================================
-- Marks visits and recurring series created by a tenant schedule CSV import,
-- stores the source job or visit id, and remembers whether imported rows
-- should receive visit reminders.
--
-- Existing visits and series keep reminders on (visit_reminders_enabled
-- defaults true). Import writes the flag from the office checkbox, which
-- defaults off. The nightly materializer copies imported_at, import_notes,
-- and visit_reminders_enabled onto later visits it generates for an imported
-- series.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop index if exists public.tenant_scheduled_visits_tenant_external_ref_idx;
--   drop index if exists public.recurring_appointment_rules_tenant_external_ref_idx;
--   alter table public.tenant_scheduled_visits
--     drop column if exists visit_reminders_enabled,
--     drop column if exists imported_at,
--     drop column if exists external_ref;
--   alter table public.recurring_appointment_rules
--     drop column if exists import_notes,
--     drop column if exists visit_reminders_enabled,
--     drop column if exists imported_at,
--     drop column if exists external_ref;
--   Restore split_recurring_series from 0153_series_saved_crew.sql.

alter table public.tenant_scheduled_visits
  add column if not exists external_ref text;

alter table public.tenant_scheduled_visits
  add column if not exists imported_at timestamptz;

alter table public.tenant_scheduled_visits
  add column if not exists visit_reminders_enabled boolean not null default true;

alter table public.recurring_appointment_rules
  add column if not exists external_ref text;

alter table public.recurring_appointment_rules
  add column if not exists imported_at timestamptz;

alter table public.recurring_appointment_rules
  add column if not exists visit_reminders_enabled boolean not null default true;

alter table public.recurring_appointment_rules
  add column if not exists import_notes text;

comment on column public.tenant_scheduled_visits.external_ref is
  'Source job or visit id from a schedule CSV import. Null for visits created any other way.';

comment on column public.tenant_scheduled_visits.imported_at is
  'When this visit was created by a tenant schedule CSV import, including visits generated from an imported series. Null otherwise.';

comment on column public.tenant_scheduled_visits.visit_reminders_enabled is
  'When false, visit reminder email and SMS skip this visit. Import defaults this off unless the office turns reminders on.';

comment on column public.recurring_appointment_rules.external_ref is
  'Source job id from a schedule CSV import. Null for series created any other way.';

comment on column public.recurring_appointment_rules.imported_at is
  'When this series was created by a tenant schedule CSV import. Null otherwise.';

comment on column public.recurring_appointment_rules.visit_reminders_enabled is
  'Copied onto visits the materializer generates for this series. Import defaults this off unless the office turns reminders on.';

comment on column public.recurring_appointment_rules.import_notes is
  'Encrypted cleaner names and other import notes copied onto visits generated for an imported series.';

create index if not exists tenant_scheduled_visits_tenant_external_ref_idx
  on public.tenant_scheduled_visits (tenant_id, external_ref)
  where external_ref is not null;

create index if not exists recurring_appointment_rules_tenant_external_ref_idx
  on public.recurring_appointment_rules (tenant_id, external_ref)
  where external_ref is not null;

alter table public.recurring_appointment_rules
  drop constraint if exists recurring_appointment_rules_import_notes_len;

alter table public.recurring_appointment_rules
  add constraint recurring_appointment_rules_import_notes_len
  check (import_notes is null or char_length(import_notes) <= 16000);

-- Include the anchor so a this-and-future split can leave the old imported
-- series active beside the new one. Coalesce keeps a null property_id inside
-- the unique key; Postgres unique indexes otherwise treat nulls as distinct.
create unique index if not exists recurring_appointment_rules_imported_series_uidx
  on public.recurring_appointment_rules (
    tenant_id,
    customer_id,
    coalesce(property_id, '00000000-0000-0000-0000-000000000000'::uuid),
    rrule_definition,
    anchor_starts_at
  )
  where imported_at is not null and is_active;

create unique index if not exists tenant_scheduled_visits_imported_one_off_uidx
  on public.tenant_scheduled_visits (
    tenant_id,
    customer_id,
    coalesce(property_id, '00000000-0000-0000-0000-000000000000'::uuid),
    starts_at
  )
  where imported_at is not null
    and recurring_rule_id is null
    and status <> 'cancelled';

-- This-and-future splits must keep import markers so reminders stay off.
create or replace function public.split_recurring_series(
  p_tenant_id uuid,
  p_old_rule_id uuid,
  p_split jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.recurring_appointment_rules%rowtype;
  v_new public.recurring_appointment_rules%rowtype;
  v_row public.tenant_scheduled_visits%rowtype;
  v_new_id uuid;
  v_customer uuid;
  v_property uuid;
  v_quote uuid;
  v_price integer;
  v_title text;
  v_rrule text;
  v_anchor timestamptz;
  v_duration integer;
  v_horizon integer;
  v_active boolean;
  v_old_rrule text;
  v_old_active boolean;
  v_visits jsonb;
  v_crew jsonb;
  v_skips jsonb;
  v_item jsonb;
  v_ids uuid[];
  v_visit_id uuid;
  v_user_id uuid;
  v_starts timestamptz;
  v_ends timestamptz;
  v_notes text;
  v_visit_title text;
  v_visit_price integer;
  v_staffing public.visit_staffing_status;
  v_set_title boolean;
  v_set_notes boolean;
  v_set_price boolean;
  v_set_staffing boolean;
  v_have uuid[];
  v_want uuid[];
  v_skip_rule uuid;
  v_skip_at timestamptz;
  v_skip_visit uuid;
  v_found_visit uuid;
  v_count integer;
  v_saved integer;
  v_match boolean;
  v_message constant text := 'Could not save the series.';
begin
  if p_tenant_id is null or p_old_rule_id is null or jsonb_typeof(p_split) is distinct from 'object' then
    return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
  end if;

  select *
    into v_old
  from public.recurring_appointment_rules
  where id = p_old_rule_id
    and tenant_id = p_tenant_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found', 'new_series_id', null);
  end if;

  begin
    v_new_id := (p_split #>> '{new_rule,id}')::uuid;
    v_customer := (p_split #>> '{new_rule,customer_id}')::uuid;
    v_property := nullif(p_split #>> '{new_rule,property_id}', '')::uuid;
    v_quote := nullif(p_split #>> '{new_rule,quote_id}', '')::uuid;
    v_price := nullif(p_split #>> '{new_rule,expected_amount_cents}', '')::integer;
    v_title := p_split #>> '{new_rule,title}';
    v_rrule := p_split #>> '{new_rule,rrule_definition}';
    v_anchor := (p_split #>> '{new_rule,anchor_starts_at}')::timestamptz;
    v_duration := (p_split #>> '{new_rule,visit_duration_minutes}')::integer;
    v_horizon := (p_split #>> '{new_rule,horizon_days}')::integer;
    v_active := (p_split #>> '{new_rule,is_active}')::boolean;
    v_old_rrule := p_split #>> '{old_rule,rrule_definition}';
    v_old_active := (p_split #>> '{old_rule,is_active}')::boolean;
    v_visits := p_split->'visits';
    v_crew := p_split->'crew';
    v_skips := p_split->'skips';
    if v_crew is null or jsonb_typeof(v_crew) = 'null' then
      v_crew := null;
    elsif jsonb_typeof(v_crew) is distinct from 'array' then
      return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
    end if;

    if v_new_id is null
       or v_new_id = p_old_rule_id
       or v_customer is null
       or v_title is null
       or v_rrule is null
       or v_anchor is null
       or v_duration is null
       or v_duration <= 0
       or v_horizon is null
       or v_horizon < 1
       or v_horizon > 120
       or v_active is null
       or v_old_rrule is null
       or v_old_active is null
       or (v_price is not null and v_price < 0)
       or jsonb_typeof(v_visits) is distinct from 'array'
       or jsonb_typeof(v_skips) is distinct from 'array' then
      return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
    end if;

    select coalesce(array_agg((value->>'id')::uuid), '{}'::uuid[])
      into v_ids
    from jsonb_array_elements(v_visits);

    if exists (select 1 from unnest(v_ids) as visit_id where visit_id is null)
       or cardinality(v_ids) is distinct from (select count(distinct visit_id) from unnest(v_ids) as visit_id) then
      return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
    end if;

    select *
      into v_new
    from public.recurring_appointment_rules
    where id = v_new_id
    for update;

    if found then
      if v_new.tenant_id is distinct from p_tenant_id then
        return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
      end if;

      v_match := v_new.customer_id = v_customer
        and v_new.property_id is not distinct from v_property
        and v_new.quote_id is not distinct from v_quote
        and v_new.expected_amount_cents is not distinct from v_price
        and v_new.title = v_title
        and v_new.rrule_definition = v_rrule
        and v_new.anchor_starts_at = v_anchor
        and v_new.visit_duration_minutes = v_duration
        and v_new.horizon_days = v_horizon
        and v_new.is_active = v_active
        and v_new.saved_crew_id is not distinct from v_old.saved_crew_id
        and v_new.external_ref is not distinct from v_old.external_ref
        and v_new.imported_at is not distinct from v_old.imported_at
        and v_new.visit_reminders_enabled is not distinct from v_old.visit_reminders_enabled
        and v_new.import_notes is not distinct from v_old.import_notes
        and v_old.rrule_definition = v_old_rrule
        and v_old.is_active = v_old_active;

      if v_match and cardinality(v_ids) > 0 then
        select count(*)
          into v_count
        from (
          select v.id
          from public.tenant_scheduled_visits v
          where v.tenant_id = p_tenant_id
            and v.id = any (v_ids)
          order by v.id
          for update
        ) locked;

        if v_count is distinct from cardinality(v_ids) then
          v_match := false;
        end if;
      end if;

      if v_match then
        for v_item in select value from jsonb_array_elements(v_visits)
        loop
          v_visit_id := (v_item->>'id')::uuid;
          v_starts := (v_item->>'starts_at')::timestamptz;
          v_ends := (v_item->>'ends_at')::timestamptz;
          v_set_title := coalesce((v_item->>'set_title')::boolean, false);
          v_set_notes := coalesce((v_item->>'set_notes')::boolean, false);
          v_set_price := coalesce((v_item->>'set_price')::boolean, false);
          v_set_staffing := coalesce((v_item->>'set_staffing')::boolean, false);
          v_visit_title := v_item->>'title';
          v_notes := v_item->>'notes';
          v_visit_price := nullif(v_item->>'expected_amount_cents', '')::integer;
          v_staffing := null;
          if v_set_staffing then
            v_staffing := (v_item->>'staffing_status')::public.visit_staffing_status;
          end if;

          select *
            into v_row
          from public.tenant_scheduled_visits
          where id = v_visit_id
            and tenant_id = p_tenant_id;

          if not found
             or v_row.customer_id is distinct from v_old.customer_id
             or v_row.recurring_rule_id is distinct from v_new_id
             or v_row.starts_at is distinct from v_starts
             or v_row.ends_at is distinct from v_ends
             or (v_set_title and v_row.title is distinct from v_visit_title)
             or (v_set_notes and v_row.notes is distinct from v_notes)
             or (v_set_price and v_row.expected_amount_cents is distinct from v_visit_price)
             or (v_set_staffing and v_row.staffing_status is distinct from v_staffing) then
            v_match := false;
            exit;
          end if;
        end loop;
      end if;

      if v_match and v_crew is not null then
        for v_item in select value from jsonb_array_elements(v_crew)
        loop
          v_visit_id := (v_item->>'visit_id')::uuid;
          if v_visit_id is null or not (v_visit_id = any (v_ids)) then
            v_match := false;
            exit;
          end if;

          select coalesce(array_agg(a.user_id order by a.user_id), '{}'::uuid[])
            into v_have
          from public.tenant_scheduled_visit_assignees a
          where a.visit_id = v_visit_id
            and exists (
              select 1
              from public.tenant_scheduled_visits v
              where v.id = a.visit_id
                and v.tenant_id = p_tenant_id
            );

          select coalesce(array_agg(distinct member_id order by member_id), '{}'::uuid[])
            into v_want
          from jsonb_array_elements_text(coalesce(v_item->'user_ids', '[]'::jsonb)) as raw(value)
          cross join lateral (select raw.value::uuid as member_id) parsed;

          if v_have is distinct from v_want then
            v_match := false;
            exit;
          end if;
        end loop;
      end if;

      if v_match then
        for v_item in select value from jsonb_array_elements(v_skips)
        loop
          v_skip_rule := (v_item->>'recurring_rule_id')::uuid;
          v_skip_at := (v_item->>'starts_at')::timestamptz;
          v_skip_visit := nullif(v_item->>'visit_id', '')::uuid;
          if v_skip_rule is null
             or v_skip_rule not in (p_old_rule_id, v_new_id)
             or v_skip_at is null then
            v_match := false;
            exit;
          end if;

          select s.visit_id
            into v_found_visit
          from public.recurring_appointment_occurrence_skips s
          where s.recurring_rule_id = v_skip_rule
            and s.starts_at = v_skip_at;

          if not found or v_found_visit is distinct from v_skip_visit then
            v_match := false;
            exit;
          end if;
        end loop;
      end if;

      if v_match then
        return jsonb_build_object('status', 'split', 'new_series_id', v_new_id);
      end if;

      return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
    end if;

    if v_customer is distinct from v_old.customer_id
       or not exists (
         select 1
         from public.customers c
         where c.id = v_customer
           and c.tenant_id = p_tenant_id
       ) then
      return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
    end if;

    if v_property is not null and not exists (
      select 1
      from public.tenant_customer_properties p
      where p.id = v_property
        and p.tenant_id = p_tenant_id
        and p.customer_id = v_customer
    ) then
      return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
    end if;

    if v_quote is not null and not exists (
      select 1
      from public.tenant_quotes q
      where q.id = v_quote
        and q.tenant_id = p_tenant_id
    ) then
      return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
    end if;

    if cardinality(v_ids) > 0 then
      select count(*)
        into v_count
      from (
        select v.id
        from public.tenant_scheduled_visits v
        where v.tenant_id = p_tenant_id
          and v.id = any (v_ids)
        order by v.id
        for update
      ) locked;

      if v_count is distinct from cardinality(v_ids) then
        return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
      end if;
    end if;

    for v_item in select value from jsonb_array_elements(v_visits)
    loop
      v_visit_id := (v_item->>'id')::uuid;
      v_starts := (v_item->>'starts_at')::timestamptz;
      v_ends := (v_item->>'ends_at')::timestamptz;
      if v_starts is null or v_ends is null or v_ends < v_starts then
        return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
      end if;

      select *
        into v_row
      from public.tenant_scheduled_visits
      where id = v_visit_id
        and tenant_id = p_tenant_id;

      if not found
         or v_row.customer_id is distinct from v_old.customer_id
         or v_row.recurring_rule_id is distinct from p_old_rule_id then
        return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
      end if;

      v_set_price := coalesce((v_item->>'set_price')::boolean, false);
      v_visit_price := nullif(v_item->>'expected_amount_cents', '')::integer;
      if v_set_price and v_visit_price is not null and v_visit_price < 0 then
        return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
      end if;
    end loop;

    if v_crew is not null then
      for v_item in select value from jsonb_array_elements(v_crew)
      loop
        v_visit_id := (v_item->>'visit_id')::uuid;
        if v_visit_id is null or not (v_visit_id = any (v_ids)) then
          return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
        end if;

        for v_user_id in
          select distinct raw.value::uuid
          from jsonb_array_elements_text(coalesce(v_item->'user_ids', '[]'::jsonb)) as raw(value)
        loop
          if not exists (
            select 1
            from public.tenant_memberships m
            where m.tenant_id = p_tenant_id
              and m.user_id = v_user_id
              and m.is_active
          ) then
            return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
          end if;
        end loop;
      end loop;
    end if;

    for v_item in select value from jsonb_array_elements(v_skips)
    loop
      v_skip_rule := (v_item->>'recurring_rule_id')::uuid;
      v_skip_visit := nullif(v_item->>'visit_id', '')::uuid;
      if v_skip_rule is null or v_skip_rule not in (p_old_rule_id, v_new_id) then
        return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
      end if;
      if v_skip_visit is not null and not exists (
        select 1
        from public.tenant_scheduled_visits v
        where v.id = v_skip_visit
          and v.tenant_id = p_tenant_id
      ) then
        return jsonb_build_object('status', 'conflict', 'new_series_id', null, 'message', v_message);
      end if;
    end loop;

    insert into public.recurring_appointment_rules (
      id,
      tenant_id,
      customer_id,
      property_id,
      quote_id,
      expected_amount_cents,
      title,
      rrule_definition,
      anchor_starts_at,
      visit_duration_minutes,
      horizon_days,
      is_active,
      saved_crew_id,
      external_ref,
      imported_at,
      visit_reminders_enabled,
      import_notes
    ) values (
      v_new_id,
      p_tenant_id,
      v_customer,
      v_property,
      v_quote,
      v_price,
      v_title,
      v_rrule,
      v_anchor,
      v_duration,
      v_horizon,
      v_active,
      v_old.saved_crew_id,
      v_old.external_ref,
      v_old.imported_at,
      v_old.visit_reminders_enabled,
      v_old.import_notes
    );

    for v_item in select value from jsonb_array_elements(v_visits)
    loop
      v_visit_id := (v_item->>'id')::uuid;
      v_starts := (v_item->>'starts_at')::timestamptz;
      v_ends := (v_item->>'ends_at')::timestamptz;
      v_set_title := coalesce((v_item->>'set_title')::boolean, false);
      v_set_notes := coalesce((v_item->>'set_notes')::boolean, false);
      v_set_price := coalesce((v_item->>'set_price')::boolean, false);
      v_set_staffing := coalesce((v_item->>'set_staffing')::boolean, false);
      v_visit_title := v_item->>'title';
      v_notes := v_item->>'notes';
      v_visit_price := nullif(v_item->>'expected_amount_cents', '')::integer;
      v_staffing := null;
      if v_set_staffing then
        v_staffing := (v_item->>'staffing_status')::public.visit_staffing_status;
      end if;

      update public.tenant_scheduled_visits v
      set
        recurring_rule_id = v_new_id,
        starts_at = v_starts,
        ends_at = v_ends,
        title = case when v_set_title then v_visit_title else v.title end,
        notes = case when v_set_notes then v_notes else v.notes end,
        expected_amount_cents = case
          when v_set_price then v_visit_price
          else v.expected_amount_cents
        end,
        staffing_status = case
          when v_set_staffing then v_staffing
          else v.staffing_status
        end
      where v.id = v_visit_id
        and v.tenant_id = p_tenant_id
        and v.customer_id = v_old.customer_id
        and v.recurring_rule_id = p_old_rule_id;

      get diagnostics v_saved = row_count;
      if v_saved <> 1 then
        raise exception 'Could not save the series.';
      end if;
    end loop;

    if v_crew is not null then
      for v_item in select value from jsonb_array_elements(v_crew)
      loop
        v_visit_id := (v_item->>'visit_id')::uuid;
        select coalesce(array_agg(distinct raw.value::uuid order by raw.value::uuid), '{}'::uuid[])
          into v_want
        from jsonb_array_elements_text(coalesce(v_item->'user_ids', '[]'::jsonb)) as raw(value);

        delete from public.tenant_scheduled_visit_assignees a
        where a.visit_id = v_visit_id
          and exists (
            select 1
            from public.tenant_scheduled_visits v
            where v.id = a.visit_id
              and v.tenant_id = p_tenant_id
              and v.recurring_rule_id = v_new_id
          );

        insert into public.tenant_scheduled_visit_assignees (visit_id, user_id)
        select v_visit_id, member_id
        from unnest(v_want) as member_id
        where exists (
          select 1
          from public.tenant_scheduled_visits v
          where v.id = v_visit_id
            and v.tenant_id = p_tenant_id
            and v.recurring_rule_id = v_new_id
        );
      end loop;
    end if;

    insert into public.recurring_appointment_occurrence_skips (
      recurring_rule_id,
      starts_at,
      visit_id
    )
    select
      (item->>'recurring_rule_id')::uuid,
      (item->>'starts_at')::timestamptz,
      nullif(item->>'visit_id', '')::uuid
    from jsonb_array_elements(v_skips) as item
    on conflict on constraint recurring_occurrence_skips_rule_starts do nothing;

    update public.recurring_appointment_rules
    set
      rrule_definition = v_old_rrule,
      is_active = v_old_active
    where id = p_old_rule_id
      and tenant_id = p_tenant_id;

    get diagnostics v_saved = row_count;
    if v_saved <> 1 then
      raise exception 'Could not save the series.';
    end if;

    return jsonb_build_object('status', 'split', 'new_series_id', v_new_id);
  exception
    when others then
      return jsonb_build_object(
        'status', 'conflict',
        'new_series_id', null,
        'message', sqlerrm
      );
  end;
end;
$$;

revoke all on function public.split_recurring_series(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.split_recurring_series(uuid, uuid, jsonb) to service_role;

comment on function public.split_recurring_series(uuid, uuid, jsonb) is
  'Splits one recurring series for a tenant in a single transaction. Locks the source series. Returns split, not_found, or conflict. A repeat of the same new series id returns split when the saved rows already match. Copies saved_crew_id and schedule-import markers from the source series onto the new series. Does not send email or SMS.';
