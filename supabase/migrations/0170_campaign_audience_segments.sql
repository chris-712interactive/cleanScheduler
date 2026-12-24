-- Saved email-campaign audience segments, the rebooking preset, and a
-- campaign pointer back to the segment that was reused.
-- Apply by hand after 0168. Do not apply this file from an agent.
--
-- Rollback:
--   drop trigger if exists tenant_email_campaigns_audience_segment_scope
--     on public.tenant_email_campaigns;
--   drop trigger if exists tenant_email_campaign_audience_segments_tenant_locked
--     on public.tenant_email_campaign_audience_segments;
--   drop trigger if exists tenant_email_campaign_audience_segments_set_updated_at
--     on public.tenant_email_campaign_audience_segments;
--   drop function if exists public.enforce_campaign_audience_segment_scope();
--   drop function if exists public.enforce_campaign_audience_segment_tenant();
--   alter table public.tenant_email_campaigns
--     drop column if exists audience_segment_id;
--   drop table if exists public.tenant_email_campaign_audience_segments;
--   alter table public.tenant_email_campaigns
--     drop constraint if exists tenant_email_campaigns_audience_preset_check;
--   alter table public.tenant_email_campaigns
--     add constraint tenant_email_campaigns_audience_preset_check check (
--       audience_preset in (
--         'all_marketable',
--         'email_preferred',
--         'residential',
--         'portal_nudge',
--         'open_balance'
--       )
--     );

alter table public.tenant_email_campaigns
  drop constraint if exists tenant_email_campaigns_audience_preset_check;

alter table public.tenant_email_campaigns
  add constraint tenant_email_campaigns_audience_preset_check check (
    audience_preset in (
      'all_marketable',
      'email_preferred',
      'residential',
      'portal_nudge',
      'open_balance',
      'rebooking'
    )
  );

create table if not exists public.tenant_email_campaign_audience_segments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  audience_preset text not null,
  rebooking_min_days integer not null default 30,
  rebooking_max_days integer not null default 60,
  created_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_email_campaign_audience_segments_name_check
    check (char_length(btrim(name)) between 1 and 80),
  constraint tenant_email_campaign_audience_segments_preset_check check (
    audience_preset in (
      'all_marketable',
      'email_preferred',
      'residential',
      'portal_nudge',
      'open_balance',
      'rebooking'
    )
  ),
  constraint tenant_email_campaign_audience_segments_rebooking_window_check check (
    rebooking_min_days between 1 and 365
    and rebooking_max_days between 1 and 365
    and rebooking_max_days >= rebooking_min_days
  )
);

create index if not exists tenant_email_campaign_audience_segments_tenant_idx
  on public.tenant_email_campaign_audience_segments (tenant_id, created_at desc);

create unique index if not exists tenant_email_campaign_audience_segments_name_uidx
  on public.tenant_email_campaign_audience_segments (tenant_id, lower(btrim(name)));

comment on table public.tenant_email_campaign_audience_segments is
  'Named audience definition a workspace can reuse on a later email campaign.';

comment on column public.tenant_email_campaign_audience_segments.rebooking_min_days is
  'Inclusive start of the rebooking window, in days since the one-time visit. Default 30.';

comment on column public.tenant_email_campaign_audience_segments.rebooking_max_days is
  'Inclusive end of the rebooking window, in days since the one-time visit. Default 60.';

alter table public.tenant_email_campaigns
  add column if not exists audience_segment_id uuid
    references public.tenant_email_campaign_audience_segments (id) on delete set null;

create index if not exists tenant_email_campaigns_audience_segment_idx
  on public.tenant_email_campaigns (audience_segment_id)
  where audience_segment_id is not null;

comment on column public.tenant_email_campaigns.audience_segment_id is
  'Saved audience this campaign reused. Null when the campaign uses a built-in preset. Cleared if the segment is deleted.';

create or replace function public.enforce_campaign_audience_segment_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.tenant_id is distinct from old.tenant_id then
    raise exception 'tenant_email_campaign_audience_segments: tenant cannot change';
  end if;
  return new;
end;
$$;

comment on function public.enforce_campaign_audience_segment_tenant() is
  'Stops a saved campaign audience from moving to another workspace.';

revoke all on function public.enforce_campaign_audience_segment_tenant() from public;
revoke all on function public.enforce_campaign_audience_segment_tenant() from anon;
grant execute on function public.enforce_campaign_audience_segment_tenant() to authenticated;
grant execute on function public.enforce_campaign_audience_segment_tenant() to service_role;

drop trigger if exists tenant_email_campaign_audience_segments_tenant_locked
  on public.tenant_email_campaign_audience_segments;
create trigger tenant_email_campaign_audience_segments_tenant_locked
before update of tenant_id on public.tenant_email_campaign_audience_segments
for each row execute procedure public.enforce_campaign_audience_segment_tenant();

drop trigger if exists tenant_email_campaign_audience_segments_set_updated_at
  on public.tenant_email_campaign_audience_segments;
create trigger tenant_email_campaign_audience_segments_set_updated_at
before update on public.tenant_email_campaign_audience_segments
for each row execute procedure public.set_updated_at();

create or replace function public.enforce_campaign_audience_segment_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  segment_tenant uuid;
begin
  if new.audience_segment_id is null then
    return new;
  end if;

  select tenant_id into segment_tenant
  from public.tenant_email_campaign_audience_segments
  where id = new.audience_segment_id;

  if segment_tenant is null then
    raise exception 'tenant_email_campaigns: audience segment not found';
  end if;
  if segment_tenant is distinct from new.tenant_id then
    raise exception 'tenant_email_campaigns: audience segment belongs to another workspace';
  end if;
  return new;
end;
$$;

comment on function public.enforce_campaign_audience_segment_scope() is
  'Rejects a campaign audience segment from another workspace.';

revoke all on function public.enforce_campaign_audience_segment_scope() from public;
revoke all on function public.enforce_campaign_audience_segment_scope() from anon;
grant execute on function public.enforce_campaign_audience_segment_scope() to authenticated;
grant execute on function public.enforce_campaign_audience_segment_scope() to service_role;

drop trigger if exists tenant_email_campaigns_audience_segment_scope
  on public.tenant_email_campaigns;
create trigger tenant_email_campaigns_audience_segment_scope
before insert or update of audience_segment_id, tenant_id on public.tenant_email_campaigns
for each row execute procedure public.enforce_campaign_audience_segment_scope();

alter table public.tenant_email_campaign_audience_segments enable row level security;
alter table public.tenant_email_campaign_audience_segments force row level security;

revoke all on table public.tenant_email_campaign_audience_segments
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.tenant_email_campaign_audience_segments
  to authenticated;
grant select, insert, update, delete on table public.tenant_email_campaign_audience_segments
  to service_role;

drop policy if exists tenant_email_campaign_audience_segments_select
  on public.tenant_email_campaign_audience_segments;
create policy tenant_email_campaign_audience_segments_select
  on public.tenant_email_campaign_audience_segments
  for select
  to authenticated
  using (
    (select public.has_tenant_membership(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  );

drop policy if exists tenant_email_campaign_audience_segments_insert
  on public.tenant_email_campaign_audience_segments;
create policy tenant_email_campaign_audience_segments_insert
  on public.tenant_email_campaign_audience_segments
  for insert
  to authenticated
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_email_campaign_audience_segments_update
  on public.tenant_email_campaign_audience_segments;
create policy tenant_email_campaign_audience_segments_update
  on public.tenant_email_campaign_audience_segments
  for update
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)))
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_email_campaign_audience_segments_delete
  on public.tenant_email_campaign_audience_segments;
create policy tenant_email_campaign_audience_segments_delete
  on public.tenant_email_campaign_audience_segments
  for delete
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)));
