-- =============================================================================
-- 0183_service_import.sql
-- =============================================================================
-- Imported service markers, job type descriptions, and one transactional
-- service import function.
--
-- Existing job type settings, quotes, and booking offers keep working if this
-- file is applied before the app code, or if the app deploys first. New columns
-- are nullable. Import fails closed until this file is applied.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop function if exists public.import_tenant_services(uuid, text, boolean, jsonb);
--   drop index if exists public.tenant_instant_booking_offers_imported_uidx;
--   drop index if exists public.tenant_service_templates_imported_uidx;
--   alter table public.tenant_instant_booking_offers
--     drop column if exists imported_at,
--     drop column if exists imported_service_source,
--     drop column if exists imported_service_id;
--   alter table public.tenant_service_templates
--     drop column if exists imported_at,
--     drop column if exists imported_service_source,
--     drop column if exists imported_service_id,
--     drop column if exists description;

alter table public.tenant_service_templates
  add column if not exists description text,
  add column if not exists imported_service_id text,
  add column if not exists imported_service_source text,
  add column if not exists imported_at timestamptz;

alter table public.tenant_instant_booking_offers
  add column if not exists imported_service_id text,
  add column if not exists imported_service_source text,
  add column if not exists imported_at timestamptz;

comment on column public.tenant_service_templates.description is
  'Optional office description for this job type. Import may fill it. Quotes do not copy it automatically.';

comment on column public.tenant_service_templates.imported_service_id is
  'Source service id from a CSV import. Unique per workspace and source when present.';

comment on column public.tenant_instant_booking_offers.imported_service_id is
  'Source service id from a CSV import. Unique per workspace and source when present.';

create unique index if not exists tenant_service_templates_imported_uidx
  on public.tenant_service_templates (tenant_id, imported_service_source, imported_service_id)
  where imported_service_id is not null
    and imported_service_source is not null;

create unique index if not exists tenant_instant_booking_offers_imported_uidx
  on public.tenant_instant_booking_offers (tenant_id, imported_service_source, imported_service_id)
  where imported_service_id is not null
    and imported_service_source is not null;

create or replace function public.import_tenant_services(
  p_tenant_id uuid,
  p_source text,
  p_allow_custom boolean,
  p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source text;
  v_row jsonb;
  v_name text;
  v_imported_id text;
  v_description text;
  v_job_type public.customer_property_kind;
  v_duration integer;
  v_crew integer;
  v_pricing text;
  v_amount integer;
  v_sqft integer;
  v_bed integer;
  v_bath integer;
  v_frequency public.quote_line_frequency;
  v_create_offer boolean;
  v_hours numeric;
  v_custom_count integer;
  v_template_id uuid;
  v_offer_id uuid;
  v_match_count integer;
  v_existing_imported text;
  v_existing_amount integer;
  v_is_system boolean;
  v_created_types integer := 0;
  v_created_offers integer := 0;
  v_linked integer := 0;
  v_skipped integer := 0;
  v_results jsonb := '[]'::jsonb;
  v_audience public.booking_service_audience;
  v_offer_method public.instant_booking_pricing_method;
  v_template_pricing public.quote_line_pricing_method;
  v_row_created boolean;
  v_name_matches integer;
begin
  if p_tenant_id is null then
    raise exception 'Workspace is required.';
  end if;
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'Workspace was not found.';
  end if;

  v_source := lower(btrim(coalesce(p_source, '')));
  if v_source not in ('jobber', 'housecall', 'generic') then
    raise exception 'Import source is not supported.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Import rows must be a list.';
  end if;
  if jsonb_array_length(p_rows) > 10000 then
    raise exception 'Imports are limited to 10000 rows.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text, 183));

  if not exists (
    select 1
    from public.tenant_service_templates st
    where st.tenant_id = p_tenant_id
      and st.kind = 'service_line'::public.tenant_service_template_kind
  ) then
    insert into public.tenant_service_templates (
      tenant_id, kind, name, service_label, job_type, estimated_hours,
      is_system_default, is_active, sort_order, schedule_role, default_crew_size
    )
    select
      p_tenant_id,
      'service_line'::public.tenant_service_template_kind,
      seed.name,
      seed.service_label,
      seed.job_type,
      seed.estimated_hours,
      true,
      true,
      seed.sort_order,
      seed.schedule_role,
      seed.default_crew_size
    from (
      values
        ('Deep cleaning', 'Deep cleaning', 'residential'::public.customer_property_kind, 4.0, 0, 'initial'::public.service_template_schedule_role, 2),
        ('Deep cleaning', 'Deep cleaning', 'commercial'::public.customer_property_kind, 6.0, 0, 'initial'::public.service_template_schedule_role, 2),
        ('Deep cleaning', 'Deep cleaning', 'short_term_rental'::public.customer_property_kind, 3.0, 0, 'initial'::public.service_template_schedule_role, 2),
        ('Deep cleaning', 'Deep cleaning', 'other'::public.customer_property_kind, 4.0, 0, 'initial'::public.service_template_schedule_role, 2),
        ('Standard cleaning', 'Standard cleaning', 'residential'::public.customer_property_kind, 2.0, 1, 'recurring'::public.service_template_schedule_role, 1),
        ('Standard cleaning', 'Standard cleaning', 'commercial'::public.customer_property_kind, 3.0, 1, 'recurring'::public.service_template_schedule_role, 1),
        ('Standard cleaning', 'Standard cleaning', 'short_term_rental'::public.customer_property_kind, 2.0, 1, 'recurring'::public.service_template_schedule_role, 1),
        ('Standard cleaning', 'Standard cleaning', 'other'::public.customer_property_kind, 2.0, 1, 'recurring'::public.service_template_schedule_role, 1),
        ('Move-out deep clean', 'Move-out deep clean', 'residential'::public.customer_property_kind, 5.0, 2, 'initial'::public.service_template_schedule_role, 1),
        ('Move-out deep clean', 'Move-out deep clean', 'commercial'::public.customer_property_kind, 8.0, 2, 'initial'::public.service_template_schedule_role, 1),
        ('Move-out deep clean', 'Move-out deep clean', 'short_term_rental'::public.customer_property_kind, 4.0, 2, 'initial'::public.service_template_schedule_role, 1),
        ('Move-out deep clean', 'Move-out deep clean', 'other'::public.customer_property_kind, 5.0, 2, 'initial'::public.service_template_schedule_role, 1),
        ('Initial / first clean', 'Initial / first clean', 'residential'::public.customer_property_kind, 3.0, 3, 'initial'::public.service_template_schedule_role, 1),
        ('Initial / first clean', 'Initial / first clean', 'commercial'::public.customer_property_kind, 4.0, 3, 'initial'::public.service_template_schedule_role, 1),
        ('Initial / first clean', 'Initial / first clean', 'short_term_rental'::public.customer_property_kind, 3.0, 3, 'initial'::public.service_template_schedule_role, 1),
        ('Initial / first clean', 'Initial / first clean', 'other'::public.customer_property_kind, 3.0, 3, 'initial'::public.service_template_schedule_role, 1)
    ) as seed(name, service_label, job_type, estimated_hours, sort_order, schedule_role, default_crew_size);
  end if;

  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_name := btrim(coalesce(v_row->>'name', ''));
    v_imported_id := nullif(btrim(coalesce(v_row->>'imported_id', '')), '');
    v_description := nullif(btrim(coalesce(v_row->>'description', '')), '');
    v_duration := coalesce((v_row->>'duration_minutes')::integer, 120);
    v_crew := coalesce((v_row->>'crew_size')::integer, 1);
    v_pricing := lower(btrim(coalesce(v_row->>'pricing_method', 'flat')));
    v_amount := nullif(v_row->>'amount_cents', '')::integer;
    v_sqft := coalesce(nullif(v_row->>'per_sqft_cents', '')::integer, 0);
    v_bed := coalesce(nullif(v_row->>'per_bedroom_cents', '')::integer, 0);
    v_bath := coalesce(nullif(v_row->>'per_bathroom_cents', '')::integer, 0);
    v_create_offer := coalesce((v_row->>'create_offer')::boolean, false);
    v_template_id := null;
    v_offer_id := null;
    v_row_created := false;
    v_name_matches := 0;

    begin
      v_job_type := (v_row->>'job_type')::public.customer_property_kind;
    exception
      when others then
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'error',
          'reason', 'Property kind is not valid.'
        ));
        continue;
    end;

    if char_length(v_name) < 2 then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'error',
        'reason', 'Service name must be at least 2 characters.'
      ));
      continue;
    end if;
    if v_duration <= 0 or v_duration > 1440 then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'error',
        'reason', 'Duration must be greater than 0 and up to 24 hours.'
      ));
      continue;
    end if;
    if v_crew < 1 or v_crew > 8 then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'error',
        'reason', 'Crew size must be between 1 and 8.'
      ));
      continue;
    end if;
    if v_pricing not in ('flat', 'hourly', 'per_sqft', 'beds_baths') then
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'error',
        'reason', 'Pricing type is not supported.'
      ));
      continue;
    end if;

    begin
      v_frequency := nullif(v_row->>'frequency', '')::public.quote_line_frequency;
    exception
      when others then
        v_frequency := null;
    end;

    v_hours := round((v_duration::numeric / 60.0), 2);
    v_template_pricing := case
      when v_pricing = 'hourly' then 'hourly'::public.quote_line_pricing_method
      when v_pricing = 'per_sqft' then 'per_sqft'::public.quote_line_pricing_method
      else 'flat'::public.quote_line_pricing_method
    end;
    v_offer_method := case
      when v_pricing = 'per_sqft' then 'per_sqft'::public.instant_booking_pricing_method
      when v_pricing = 'beds_baths' then 'beds_baths'::public.instant_booking_pricing_method
      else 'flat'::public.instant_booking_pricing_method
    end;
    v_audience := case
      when v_job_type = 'commercial'::public.customer_property_kind
        then 'commercial'::public.booking_service_audience
      else 'residential'::public.booking_service_audience
    end;

    -- Match imported id first, then name and property kind, including inactive rows.
    if v_imported_id is not null then
      select count(*) into v_match_count
      from public.tenant_service_templates st
      where st.tenant_id = p_tenant_id
        and st.kind = 'service_line'::public.tenant_service_template_kind
        and st.imported_service_source = v_source
        and st.imported_service_id = v_imported_id;
      if v_match_count > 1 then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', 'More than one job type already uses that imported id.'
        ));
        continue;
      end if;
      if v_match_count = 1 then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', 'That imported service is already in this workspace.'
        ));
        continue;
      end if;
    end if;

    select count(*) into v_name_matches
    from public.tenant_service_templates st
    where st.tenant_id = p_tenant_id
      and st.kind = 'service_line'::public.tenant_service_template_kind
      and st.job_type = v_job_type
      and lower(btrim(coalesce(st.service_label, st.name))) = lower(v_name);

    if v_name_matches > 1 then
      v_skipped := v_skipped + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_row', v_row->>'source_row',
        'status', 'skipped',
        'reason', 'More than one job type matches that name and property kind.'
      ));
      continue;
    end if;

    if v_name_matches = 1 then
      select st.id, st.imported_service_id, st.amount_cents, st.is_system_default
        into v_template_id, v_existing_imported, v_existing_amount, v_is_system
      from public.tenant_service_templates st
      where st.tenant_id = p_tenant_id
        and st.kind = 'service_line'::public.tenant_service_template_kind
        and st.job_type = v_job_type
        and lower(btrim(coalesce(st.service_label, st.name))) = lower(v_name)
      limit 1;

      if v_existing_imported is not null
         and v_imported_id is not null
         and v_existing_imported <> v_imported_id then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', 'A different imported id already uses that service name.'
        ));
        continue;
      end if;

      if v_existing_imported is not null then
        v_skipped := v_skipped + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'source_row', v_row->>'source_row',
          'status', 'skipped',
          'reason', 'That service is already in this workspace.'
        ));
        continue;
      end if;

      -- First link: stamp the imported id. Fill an empty price. Do not overwrite a saved price.
      update public.tenant_service_templates
      set
        imported_service_id = coalesce(imported_service_id, v_imported_id),
        imported_service_source = case
          when imported_service_id is null and v_imported_id is not null then v_source
          else imported_service_source
        end,
        imported_at = case
          when imported_at is null and v_imported_id is not null then now()
          else imported_at
        end,
        description = coalesce(description, v_description),
        amount_cents = case
          when amount_cents is null and v_amount is not null and v_amount > 0 then v_amount
          else amount_cents
        end,
        pricing_method = case
          when amount_cents is null and v_amount is not null and v_amount > 0 then v_template_pricing
          else pricing_method
        end,
        frequency = coalesce(frequency, v_frequency)
      where id = v_template_id
        and tenant_id = p_tenant_id;

      v_linked := v_linked + 1;
    else
      if not coalesce(p_allow_custom, false) then
        -- Non-Pro: inactive offer only when a supported price exists.
        if not v_create_offer then
          v_skipped := v_skipped + 1;
          v_results := v_results || jsonb_build_array(jsonb_build_object(
            'source_row', v_row->>'source_row',
            'status', 'skipped',
            'reason', 'Custom job types need Pro. This row has no booking price to import.'
          ));
          continue;
        end if;
      else
        select count(*) into v_custom_count
        from public.tenant_service_templates st
        where st.tenant_id = p_tenant_id
          and st.kind = 'service_line'::public.tenant_service_template_kind
          and st.is_system_default = false;
        if v_custom_count >= 50 then
          v_skipped := v_skipped + 1;
          v_results := v_results || jsonb_build_array(jsonb_build_object(
            'source_row', v_row->>'source_row',
            'status', 'skipped',
            'reason', 'Custom service type limit reached (50).'
          ));
          continue;
        end if;

        insert into public.tenant_service_templates (
          tenant_id, kind, name, service_label, job_type, estimated_hours,
          default_crew_size, schedule_role, is_system_default, is_active, sort_order,
          amount_cents, pricing_method, frequency, description,
          imported_service_id, imported_service_source, imported_at
        ) values (
          p_tenant_id,
          'service_line'::public.tenant_service_template_kind,
          v_name,
          v_name,
          v_job_type,
          v_hours,
          v_crew,
          'standard'::public.service_template_schedule_role,
          false,
          true,
          100,
          case when v_amount is not null and v_amount > 0 then v_amount else null end,
          v_template_pricing,
          v_frequency,
          v_description,
          v_imported_id,
          case when v_imported_id is not null then v_source else null end,
          case when v_imported_id is not null then now() else now() end
        )
        returning id into v_template_id;
        v_created_types := v_created_types + 1;
        v_row_created := true;
      end if;
    end if;

    if v_create_offer and v_duration >= 15 and v_duration <= 720 then
      -- Offer match: linked job type, then name and audience.
      if v_imported_id is not null then
        select o.id into v_offer_id
        from public.tenant_instant_booking_offers o
        where o.tenant_id = p_tenant_id
          and o.imported_service_source = v_source
          and o.imported_service_id = v_imported_id
        limit 1;
      end if;
      if v_offer_id is null and v_template_id is not null then
        select o.id into v_offer_id
        from public.tenant_instant_booking_offers o
        where o.tenant_id = p_tenant_id
          and o.service_template_id = v_template_id
        order by o.created_at
        limit 1;
      end if;
      if v_offer_id is null then
        select count(*) into v_match_count
        from public.tenant_instant_booking_offers o
        where o.tenant_id = p_tenant_id
          and lower(btrim(o.name)) = lower(v_name)
          and o.audience = v_audience;
        if v_match_count > 1 then
          v_results := v_results || jsonb_build_array(jsonb_build_object(
            'source_row', v_row->>'source_row',
            'status', case when v_template_id is null then 'skipped' else 'linked' end,
            'reason', 'More than one booking offer matches that name.',
            'template_id', v_template_id
          ));
          continue;
        end if;
        if v_match_count = 1 then
          select o.id into v_offer_id
          from public.tenant_instant_booking_offers o
          where o.tenant_id = p_tenant_id
            and lower(btrim(o.name)) = lower(v_name)
            and o.audience = v_audience
          limit 1;
        end if;
      end if;

      if v_offer_id is not null then
        update public.tenant_instant_booking_offers
        set
          imported_service_id = coalesce(imported_service_id, v_imported_id),
          imported_service_source = case
            when imported_service_id is null and v_imported_id is not null then v_source
            else imported_service_source
          end,
          imported_at = case
            when imported_at is null and v_imported_id is not null then now()
            else imported_at
          end,
          service_template_id = coalesce(service_template_id, v_template_id)
        where id = v_offer_id
          and tenant_id = p_tenant_id;
      else
        insert into public.tenant_instant_booking_offers (
          tenant_id, service_template_id, name, duration_minutes, pricing_method,
          base_amount_cents, per_sqft_cents, per_bedroom_cents, per_bathroom_cents,
          currency, audience, zone_ids, is_active, sort_order,
          imported_service_id, imported_service_source, imported_at
        ) values (
          p_tenant_id,
          v_template_id,
          v_name,
          v_duration,
          v_offer_method,
          case when v_offer_method = 'flat'::public.instant_booking_pricing_method
            then coalesce(v_amount, 0) else 0 end,
          case when v_offer_method = 'per_sqft'::public.instant_booking_pricing_method
            then v_sqft else 0 end,
          case when v_offer_method = 'beds_baths'::public.instant_booking_pricing_method
            then v_bed else 0 end,
          case when v_offer_method = 'beds_baths'::public.instant_booking_pricing_method
            then v_bath else 0 end,
          'usd',
          v_audience,
          '{}',
          false,
          100,
          v_imported_id,
          case when v_imported_id is not null then v_source else null end,
          now()
        )
        returning id into v_offer_id;
        v_created_offers := v_created_offers + 1;
      end if;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'source_row', v_row->>'source_row',
      'status', case when v_row_created then 'created' else 'linked' end,
      'template_id', v_template_id,
      'offer_id', v_offer_id
    ));
  end loop;

  return jsonb_build_object(
    'created_job_types', v_created_types,
    'created_offers', v_created_offers,
    'linked', v_linked,
    'skipped', v_skipped,
    'rows', v_results
  );
end;
$$;

revoke all on function public.import_tenant_services(uuid, text, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_tenant_services(uuid, text, boolean, jsonb)
  to service_role;

comment on function public.import_tenant_services(uuid, text, boolean, jsonb) is
  'Imports selected service rows for one workspace in a single transaction. Locks the workspace, seeds built-in job types when the catalog is empty, rechecks matching and the 50 custom-type limit, and writes inactive booking offers. Does not send email, SMS, or webhooks.';
