-- Client ratings after a completed service visit.
-- Apply by hand after 0148. Do not apply this file from an agent.
--
-- Owners and admins read every rating in the workspace. A cleaner reads ratings
-- on visits they are assigned to. Viewers, other workspaces, and anon read none.
-- Writes are service role only, after the token route or the customer portal action.

alter table public.tenant_operational_settings
  add column if not exists client_ratings_enabled boolean not null default true,
  add column if not exists client_rating_low_score_threshold integer not null default 3;

alter table public.tenant_operational_settings
  drop constraint if exists tenant_operational_settings_rating_threshold_check;

alter table public.tenant_operational_settings
  add constraint tenant_operational_settings_rating_threshold_check
  check (client_rating_low_score_threshold between 1 and 5);

comment on column public.tenant_operational_settings.client_ratings_enabled is
  'When true, completed service visits can be rated from the email link or the customer portal.';

comment on column public.tenant_operational_settings.client_rating_low_score_threshold is
  'Ratings at or below this value alert the office once per visit. Default 3.';

create table if not exists public.tenant_visit_ratings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  visit_id uuid not null references public.tenant_scheduled_visits (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  rating smallint not null,
  comment text,
  source text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_visit_ratings_visit_unique unique (visit_id),
  constraint tenant_visit_ratings_rating_check check (rating between 1 and 5),
  constraint tenant_visit_ratings_comment_len check (comment is null or char_length(comment) <= 2000),
  constraint tenant_visit_ratings_source_check check (source in ('email', 'portal'))
);

create index if not exists tenant_visit_ratings_tenant_created_idx
  on public.tenant_visit_ratings (tenant_id, created_at desc);

comment on table public.tenant_visit_ratings is
  'One client rating per visit. Editable for 7 days. source is email or portal.';

create table if not exists public.tenant_visit_rating_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  visit_id uuid not null references public.tenant_scheduled_visits (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint tenant_visit_rating_tokens_hash_unique unique (token_hash),
  constraint tenant_visit_rating_tokens_hash_sha256 check (token_hash ~ '^[0-9a-f]{64}$')
);

create index if not exists tenant_visit_rating_tokens_visit_idx
  on public.tenant_visit_rating_tokens (tenant_id, visit_id);

comment on table public.tenant_visit_rating_tokens is
  'SHA-256 of a single-use rating link. The raw token is not stored. Expires about 30 days after it is issued.';

create or replace function public.tenant_visit_ratings_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tenant_visit_ratings_touch on public.tenant_visit_ratings;
create trigger tenant_visit_ratings_touch
before update on public.tenant_visit_ratings
for each row execute procedure public.tenant_visit_ratings_touch();

revoke all on function public.tenant_visit_ratings_touch() from public;
revoke all on function public.tenant_visit_ratings_touch() from anon;
revoke all on function public.tenant_visit_ratings_touch() from authenticated;
grant execute on function public.tenant_visit_ratings_touch() to service_role;

-- Assignee rows are not granted to authenticated, so this lookup is security definer.
create or replace function public.can_read_visit_rating(p_tenant uuid, p_visit uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and (
      public.is_tenant_office_member(p_tenant)
      or exists (
        select 1
        from public.tenant_memberships m
        where m.tenant_id = p_tenant
          and m.user_id = (select auth.uid())
          and m.is_active
          and m.role = 'employee'
          and exists (
            select 1
            from public.tenant_scheduled_visit_assignees a
            join public.tenant_scheduled_visits v on v.id = a.visit_id
            where a.visit_id = p_visit
              and v.tenant_id = p_tenant
              and a.user_id = (select auth.uid())
          )
      )
    );
$$;

comment on function public.can_read_visit_rating(uuid, uuid) is
  'Owners and admins read every rating in the workspace. An employee reads a rating only when assigned to that visit.';

revoke all on function public.can_read_visit_rating(uuid, uuid) from public;
revoke all on function public.can_read_visit_rating(uuid, uuid) from anon;
grant execute on function public.can_read_visit_rating(uuid, uuid) to authenticated;
grant execute on function public.can_read_visit_rating(uuid, uuid) to service_role;

alter table public.tenant_visit_ratings enable row level security;
alter table public.tenant_visit_ratings force row level security;
alter table public.tenant_visit_rating_tokens enable row level security;
alter table public.tenant_visit_rating_tokens force row level security;

revoke all on table public.tenant_visit_ratings from public, anon, authenticated, service_role;
revoke all on table public.tenant_visit_rating_tokens from public, anon, authenticated, service_role;

grant select on table public.tenant_visit_ratings to authenticated;
grant select, insert, update, delete on table public.tenant_visit_ratings to service_role;
grant select, insert, update, delete on table public.tenant_visit_rating_tokens to service_role;

drop policy if exists tenant_visit_ratings_read on public.tenant_visit_ratings;
create policy tenant_visit_ratings_read
  on public.tenant_visit_ratings
  for select
  to authenticated
  using (
    (select public.can_read_visit_rating(tenant_id, visit_id))
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );

alter table public.tenant_visit_alerts
  drop constraint if exists tenant_visit_alerts_kind_check;

alter table public.tenant_visit_alerts
  add constraint tenant_visit_alerts_kind_check
  check (kind in ('visit_cancelled', 'payment_failed', 'low_rating'));

comment on table public.tenant_visit_alerts is
  'In-app notice when a visit is cancelled, a card hold fails, or a client leaves a low rating. user_id null is the office. A set user_id is that cleaner.';
