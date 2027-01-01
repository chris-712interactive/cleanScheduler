-- =============================================================================
-- 0186_quote_invoice_settings_write_rls.sql
-- =============================================================================
-- Quotes, quote line items, invoices, invoice payments, service zones,
-- instant-booking zone coverage, and operational settings currently let any
-- active workspace member insert, update, or delete. App writes already go
-- through the service role after a permission check. Quotes and invoices
-- allow quotes.manage or billing.manage, including custom roles. Those writes
-- use createAdminClient(), so tightening user-scoped RLS to office members
-- does not block the app. Settings screens that change zones, coverage, and
-- operational settings already require owners and admins, except a few
-- service-role paths that also check a permission key.
--
-- Reads stay the same: any active member of the workspace, a platform admin
-- with a live support session, and the existing customer invoice and payment
-- reads. Public booking, guest pay, reports, scheduling, and field staff keep
-- the reads they already have.
--
-- Writes: an active owner or admin of the same workspace, service_role, and
-- a platform admin with a live support session. Those support-session writes
-- were already on the previous policies. Quote writes still require a null
-- customer_id or a customer in the same workspace.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop policy if exists "tenant_quotes_office_write" on public.tenant_quotes;
--   create policy "tenant_quotes_admin_or_tenant_member_write"
--     on public.tenant_quotes
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check (
--       (public.is_platform_admin() and public.has_live_support_session(tenant_id))
--       or (
--         public.has_tenant_membership(tenant_id)
--         and (
--           customer_id is null
--           or exists (
--             select 1 from public.customers cu
--             where cu.id = tenant_quotes.customer_id
--               and cu.tenant_id = tenant_quotes.tenant_id
--           )
--         )
--       )
--     );
--   drop policy if exists "tenant_quote_line_items_office_write" on public.tenant_quote_line_items;
--   create policy "tenant_quote_line_items_member_write"
--     on public.tenant_quote_line_items
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_invoices_office_write" on public.tenant_invoices;
--   create policy "tenant_invoices_member_write"
--     on public.tenant_invoices
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_invoice_payments_office_write" on public.tenant_invoice_payments;
--   create policy "tenant_invoice_payments_member_write"
--     on public.tenant_invoice_payments
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_operational_settings_office_write" on public.tenant_operational_settings;
--   create policy "tenant_operational_settings_member_write"
--     on public.tenant_operational_settings
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_service_zones_office_write" on public.tenant_service_zones;
--   drop policy if exists "tenant_service_zones_member_read" on public.tenant_service_zones;
--   create policy "tenant_service_zones_member_all"
--     on public.tenant_service_zones
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_instant_booking_zone_coverage_office_write"
--     on public.tenant_instant_booking_zone_coverage;
--   drop policy if exists "tenant_instant_booking_zone_coverage_member_read"
--     on public.tenant_instant_booking_zone_coverage;
--   create policy "tenant_instant_booking_zone_coverage_member_all"
--     on public.tenant_instant_booking_zone_coverage
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));

drop policy if exists "tenant_quotes_admin_or_tenant_member_write" on public.tenant_quotes;

create policy "tenant_quotes_office_write"
  on public.tenant_quotes
  for all
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  )
  with check (
    (
      (select public.is_tenant_office_member(tenant_id))
      or (
        (select public.is_platform_admin())
        and (select public.has_live_support_session(tenant_id))
      )
    )
    and (
      customer_id is null
      or exists (
        select 1
        from public.customers cu
        where cu.id = tenant_quotes.customer_id
          and cu.tenant_id = tenant_quotes.tenant_id
      )
    )
  );

drop policy if exists "tenant_quote_line_items_member_write" on public.tenant_quote_line_items;

create policy "tenant_quote_line_items_office_write"
  on public.tenant_quote_line_items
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

drop policy if exists "tenant_invoices_member_write" on public.tenant_invoices;

create policy "tenant_invoices_office_write"
  on public.tenant_invoices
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

drop policy if exists "tenant_invoice_payments_member_write" on public.tenant_invoice_payments;

create policy "tenant_invoice_payments_office_write"
  on public.tenant_invoice_payments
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

drop policy if exists "tenant_operational_settings_member_write" on public.tenant_operational_settings;

create policy "tenant_operational_settings_office_write"
  on public.tenant_operational_settings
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

drop policy if exists "tenant_service_zones_member_all" on public.tenant_service_zones;

create policy "tenant_service_zones_member_read"
  on public.tenant_service_zones
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

create policy "tenant_service_zones_office_write"
  on public.tenant_service_zones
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

drop policy if exists "tenant_instant_booking_zone_coverage_member_all"
  on public.tenant_instant_booking_zone_coverage;

create policy "tenant_instant_booking_zone_coverage_member_read"
  on public.tenant_instant_booking_zone_coverage
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

create policy "tenant_instant_booking_zone_coverage_office_write"
  on public.tenant_instant_booking_zone_coverage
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
