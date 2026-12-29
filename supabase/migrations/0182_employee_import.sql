-- =============================================================================
-- 0182_employee_import.sql
-- =============================================================================
-- Tenant roster of imported employees, encrypted phone and cleaner values on
-- imported visits and series, and the chosen assignees those rows remember.
--
-- Existing invite acceptance, scheduling, and the nightly materializer keep
-- working if this file is applied before the app code, or if the app deploys
-- first. New columns are nullable. There is no unique index on roster email,
-- imported employee id, or visit cleaner value, so a normal visit edit or a
-- this-and-future series split cannot fail on a duplicate import key.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   Restore split_recurring_series from 0181_schedule_csv_import.sql.
--   drop table if exists public.tenant_imported_employees;
--   alter table public.tenant_scheduled_visits
--     drop column if exists imported_assignment_applied_at,
--     drop column if exists imported_assignee_user_ids,
--     drop column if exists imported_roster_ids,
--     drop column if exists imported_cleaner_conflict,
--     drop column if exists imported_employee_ids,
--     drop column if exists imported_cleaner_value;
--   alter table public.recurring_appointment_rules
--     drop column if exists imported_assignment_applied_at,
--     drop column if exists imported_assignee_user_ids,
--     drop column if exists imported_roster_ids,
--     drop column if exists imported_cleaner_conflict,
--     drop column if exists imported_employee_ids,
--     drop column if exists imported_cleaner_value;

create table if not exists public.tenant_imported_employees (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  full_name text not null,
  email_normalized text not null,
  phone text,
  phone_lookup_hash text,
  imported_employee_id text,
  source text not null,
  invite_token uuid references public.employee_invites (token) on delete set null,
  user_id uuid,
  membership_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_imported_employees_full_name_len
    check (char_length(btrim(full_name)) between 1 and 200),
  constraint tenant_imported_employees_email_len
    check (char_length(email_normalized) between 3 and 320),
  constraint tenant_imported_employees_phone_len
    check (phone is null or char_length(phone) <= 512),
  constraint tenant_imported_employees_source_check
    check (source in ('csv', 'schedule', 'visits'))
);

comment on table public.tenant_imported_employees is
  'Imported field employees for one workspace. Links a pending invite and, after acceptance, the membership. Not a login by itself.';

comment on column public.tenant_imported_employees.phone is
  'Encrypted phone from the employee import. Null when the file had no phone.';

comment on column public.tenant_imported_employees.imported_employee_id is
  'Source employee id from the import file. Used to match later schedule rows. Not unique, so a re-upload can match without blocking edits.';

create index if not exists tenant_imported_employees_tenant_id_idx
  on public.tenant_imported_employees (tenant_id, id);

create index if not exists tenant_imported_employees_tenant_email_idx
  on public.tenant_imported_employees (tenant_id, email_normalized);

create index if not exists tenant_imported_employees_tenant_source_id_idx
  on public.tenant_imported_employees (tenant_id, imported_employee_id)
  where imported_employee_id is not null;

create index if not exists tenant_imported_employees_invite_token_idx
  on public.tenant_imported_employees (invite_token)
  where invite_token is not null;

create index if not exists tenant_imported_employees_phone_lookup_hash_idx
  on public.tenant_imported_employees (tenant_id, phone_lookup_hash)
  where phone_lookup_hash is not null;

alter table public.tenant_imported_employees enable row level security;
alter table public.tenant_imported_employees force row level security;

revoke all on table public.tenant_imported_employees from public, anon, authenticated, service_role;
grant select on table public.tenant_imported_employees to authenticated;
grant select, insert, update, delete on table public.tenant_imported_employees to service_role;

drop policy if exists tenant_imported_employees_select on public.tenant_imported_employees;
create policy tenant_imported_employees_select
  on public.tenant_imported_employees
  for select
  to authenticated
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  );

drop policy if exists tenant_imported_employees_insert on public.tenant_imported_employees;
drop policy if exists tenant_imported_employees_update on public.tenant_imported_employees;
drop policy if exists tenant_imported_employees_delete on public.tenant_imported_employees;

alter table public.tenant_scheduled_visits
  add column if not exists imported_cleaner_value text;

alter table public.tenant_scheduled_visits
  add column if not exists imported_employee_ids text;

alter table public.tenant_scheduled_visits
  add column if not exists imported_cleaner_conflict boolean not null default false;

alter table public.tenant_scheduled_visits
  add column if not exists imported_roster_ids uuid[];

alter table public.tenant_scheduled_visits
  add column if not exists imported_assignee_user_ids uuid[];

alter table public.tenant_scheduled_visits
  add column if not exists imported_assignment_applied_at timestamptz;

alter table public.recurring_appointment_rules
  add column if not exists imported_cleaner_value text;

alter table public.recurring_appointment_rules
  add column if not exists imported_employee_ids text;

alter table public.recurring_appointment_rules
  add column if not exists imported_cleaner_conflict boolean not null default false;

alter table public.recurring_appointment_rules
  add column if not exists imported_roster_ids uuid[];

alter table public.recurring_appointment_rules
  add column if not exists imported_assignee_user_ids uuid[];

alter table public.recurring_appointment_rules
  add column if not exists imported_assignment_applied_at timestamptz;

alter table public.tenant_scheduled_visits
  drop constraint if exists tenant_scheduled_visits_imported_cleaner_value_len;

alter table public.tenant_scheduled_visits
  add constraint tenant_scheduled_visits_imported_cleaner_value_len
  check (imported_cleaner_value is null or char_length(imported_cleaner_value) <= 16000);

alter table public.recurring_appointment_rules
  drop constraint if exists recurring_appointment_rules_imported_cleaner_value_len;

alter table public.recurring_appointment_rules
  add constraint recurring_appointment_rules_imported_cleaner_value_len
  check (imported_cleaner_value is null or char_length(imported_cleaner_value) <= 16000);

comment on column public.tenant_scheduled_visits.imported_cleaner_value is
  'Encrypted original cleaner value from a schedule import. Used to review assignment. Null when the visit was not imported with a cleaner.';

comment on column public.tenant_scheduled_visits.imported_employee_ids is
  'Optional source employee ids from a schedule import, stored as a comma-separated list.';

comment on column public.tenant_scheduled_visits.imported_assignment_applied_at is
  'When imported assignment was applied or confirmed. A later office unassign stays unassigned because this timestamp is already set.';

comment on column public.recurring_appointment_rules.imported_cleaner_value is
  'Encrypted original cleaner value from a schedule import. Copied onto visits the materializer generates.';

comment on column public.recurring_appointment_rules.imported_cleaner_conflict is
  'True when collapsed import rows for this series named different cleaners. The office must confirm the assignment.';

comment on column public.recurring_appointment_rules.imported_assignee_user_ids is
  'Chosen individual cleaners for an imported series. The materializer copies active members onto newly generated visits on every plan.';

create index if not exists tenant_scheduled_visits_imported_assignment_idx
  on public.tenant_scheduled_visits (tenant_id, starts_at, id)
  where imported_assignment_applied_at is null
    and status = 'scheduled';

create index if not exists recurring_appointment_rules_imported_assignment_idx
  on public.recurring_appointment_rules (tenant_id, id)
  where imported_at is not null;

-- This-and-future splits must keep imported cleaner assignment with the other import markers.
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
  v_replacement_assignees uuid[];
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

    v_replacement_assignees := null;
    if v_crew is not null then
      select coalesce(array_agg(distinct member_id order by member_id), '{}'::uuid[])
        into v_replacement_assignees
      from (
        select (raw.value)::uuid as member_id
        from jsonb_array_elements(v_crew) as crew_item(value)
        cross join lateral jsonb_array_elements_text(
          coalesce(crew_item.value->'user_ids', '[]'::jsonb)
        ) as raw(value)
      ) members;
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
        and v_new.imported_cleaner_value is not distinct from v_old.imported_cleaner_value
        and v_new.imported_employee_ids is not distinct from v_old.imported_employee_ids
        and v_new.imported_cleaner_conflict is not distinct from v_old.imported_cleaner_conflict
        and v_new.imported_roster_ids is not distinct from (
          case when v_crew is not null then null else v_old.imported_roster_ids end
        )
        and v_new.imported_assignee_user_ids is not distinct from (
          case
            when v_crew is not null then v_replacement_assignees
            else v_old.imported_assignee_user_ids
          end
        )
        and (
          (v_crew is null and v_new.imported_assignment_applied_at is not distinct from v_old.imported_assignment_applied_at)
          or (v_crew is not null and v_new.imported_assignment_applied_at is not null)
        )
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
      import_notes,
      imported_cleaner_value,
      imported_employee_ids,
      imported_cleaner_conflict,
      imported_roster_ids,
      imported_assignee_user_ids,
      imported_assignment_applied_at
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
      v_old.import_notes,
      v_old.imported_cleaner_value,
      v_old.imported_employee_ids,
      v_old.imported_cleaner_conflict,
      case when v_crew is not null then null else v_old.imported_roster_ids end,
      case
        when v_crew is not null then v_replacement_assignees
        else v_old.imported_assignee_user_ids
      end,
      case
        when v_crew is not null then now()
        else v_old.imported_assignment_applied_at
      end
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
        end,
        imported_roster_ids = case
          when v_crew is not null then null
          else v.imported_roster_ids
        end,
        imported_assignee_user_ids = case
          when v_crew is not null then v_replacement_assignees
          else v.imported_assignee_user_ids
        end,
        imported_assignment_applied_at = case
          when v_crew is not null then now()
          else v.imported_assignment_applied_at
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
  'Splits one recurring series for a tenant in a single transaction. Locks the source series. Returns split, not_found, or conflict. A repeat of the same new series id returns split when the saved rows already match. Copies saved_crew_id, schedule-import markers, and imported cleaner assignment from the source series onto the new series. A crew replacement stores the new assignees on the new series and marks moved visits applied. Does not send email or SMS.';
