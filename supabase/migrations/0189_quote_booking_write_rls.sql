-- =============================================================================
-- 0189_quote_booking_write_rls.sql
-- =============================================================================
-- Quote pipeline stages, acceptance snapshots, e-signatures, instant bookings,
-- and instant slot tokens currently let any active workspace member insert,
-- update, or delete. App writes already go through the service role after a
-- permission or portal check. Pipeline settings require owners and admins.
-- Customer quote accept writes the e-signature with the service role. The
-- acceptance snapshot is written by a security-definer trigger. Public
-- instant booking, slot tokens, checkout, review, and arrival-size updates
-- also use the service role. hold_instant_booking and finalize_instant_booking
-- are security definer and executable only by service_role.
--
-- Reads stay the same: any active member of the workspace, and a platform
-- admin with a live support session. Quotes board, quote detail, booking
-- review, visit size, and field staff keep the reads they already have.
-- Customer portal and public booking keep reading through the service role.
--
-- Writes: an active owner or admin of the same workspace, service_role, and
-- a platform admin with a live support session. Those support-session writes
-- were already on the previous policies.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent. Agents must not apply it. The parent
-- applies it.
--
-- Rollback:
--   drop policy if exists "tenant_quote_pipeline_stages_office_write"
--     on public.tenant_quote_pipeline_stages;
--   drop policy if exists "tenant_quote_pipeline_stages_member_read"
--     on public.tenant_quote_pipeline_stages;
--   create policy "tenant_quote_pipeline_stages_member_all"
--     on public.tenant_quote_pipeline_stages
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_quote_acceptance_snapshots_office_write"
--     on public.tenant_quote_acceptance_snapshots;
--   create policy "tenant_quote_acceptance_snapshots_member_write"
--     on public.tenant_quote_acceptance_snapshots
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_quote_e_signatures_office_write"
--     on public.tenant_quote_acceptance_e_signatures;
--   create policy "tenant_quote_e_signatures_member_write"
--     on public.tenant_quote_acceptance_e_signatures
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_instant_bookings_office_write"
--     on public.tenant_instant_bookings;
--   drop policy if exists "tenant_instant_bookings_member_read"
--     on public.tenant_instant_bookings;
--   create policy "tenant_instant_bookings_member_all"
--     on public.tenant_instant_bookings
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));
--   drop policy if exists "tenant_instant_slot_tokens_office_write"
--     on public.tenant_instant_slot_tokens;
--   drop policy if exists "tenant_instant_slot_tokens_member_read"
--     on public.tenant_instant_slot_tokens;
--   create policy "tenant_instant_slot_tokens_member_all"
--     on public.tenant_instant_slot_tokens
--     for all
--     using ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id))
--     with check ((public.is_platform_admin() and public.has_live_support_session(tenant_id)) or public.has_tenant_membership(tenant_id));

drop policy if exists "tenant_quote_pipeline_stages_member_all"
  on public.tenant_quote_pipeline_stages;

create policy "tenant_quote_pipeline_stages_member_read"
  on public.tenant_quote_pipeline_stages
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

create policy "tenant_quote_pipeline_stages_office_write"
  on public.tenant_quote_pipeline_stages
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

drop policy if exists "tenant_quote_acceptance_snapshots_member_write"
  on public.tenant_quote_acceptance_snapshots;

create policy "tenant_quote_acceptance_snapshots_office_write"
  on public.tenant_quote_acceptance_snapshots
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

drop policy if exists "tenant_quote_e_signatures_member_write"
  on public.tenant_quote_acceptance_e_signatures;

create policy "tenant_quote_e_signatures_office_write"
  on public.tenant_quote_acceptance_e_signatures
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

drop policy if exists "tenant_instant_bookings_member_all" on public.tenant_instant_bookings;

create policy "tenant_instant_bookings_member_read"
  on public.tenant_instant_bookings
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

create policy "tenant_instant_bookings_office_write"
  on public.tenant_instant_bookings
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

drop policy if exists "tenant_instant_slot_tokens_member_all"
  on public.tenant_instant_slot_tokens;

create policy "tenant_instant_slot_tokens_member_read"
  on public.tenant_instant_slot_tokens
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

create policy "tenant_instant_slot_tokens_office_write"
  on public.tenant_instant_slot_tokens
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
