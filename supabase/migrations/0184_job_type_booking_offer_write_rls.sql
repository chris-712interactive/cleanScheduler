-- =============================================================================
-- 0184_job_type_booking_offer_write_rls.sql
-- =============================================================================
-- Job types (tenant_service_templates) and booking offers
-- (tenant_instant_booking_offers) currently let any active workspace member
-- insert, update, or delete. The app only lets owners and admins manage them.
--
-- Reads stay the same: any active member of the workspace, and a platform
-- admin with a live support session. Public booking, quotes, scheduling,
-- imports, and field staff keep the reads they already have.
--
-- Writes: an active owner or admin of the same workspace, service_role, and
-- a platform admin with a live support session. Those support-session writes
-- were already on the previous policies.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop policy if exists "tenant_instant_booking_offers_office_write"
--     on public.tenant_instant_booking_offers;
--   drop policy if exists "tenant_instant_booking_offers_member_read"
--     on public.tenant_instant_booking_offers;
--   drop policy if exists "tenant_service_templates_office_write"
--     on public.tenant_service_templates;
--   create policy "tenant_service_templates_member_write"
--     on public.tenant_service_templates
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   create policy "tenant_instant_booking_offers_member_all"
--     on public.tenant_instant_booking_offers
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));

drop policy if exists "tenant_service_templates_member_write" on public.tenant_service_templates;

create policy "tenant_service_templates_office_write"
  on public.tenant_service_templates
  for all
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  )
  with check (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  );

drop policy if exists "tenant_instant_booking_offers_member_all" on public.tenant_instant_booking_offers;

create policy "tenant_instant_booking_offers_member_read"
  on public.tenant_instant_booking_offers
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

create policy "tenant_instant_booking_offers_office_write"
  on public.tenant_instant_booking_offers
  for all
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  )
  with check (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  );
