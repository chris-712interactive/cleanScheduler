# Job type and booking offer write RLS

Migration `0184_job_type_booking_offer_write_rls.sql` is not applied from an agent. Until it is applied, any active workspace member can still insert, update, or delete `tenant_service_templates` and `tenant_instant_booking_offers` through a user-scoped database client. The app already blocks that: job type actions in `app/tenant/settings/services/actions.ts` and booking offer actions in `app/tenant/settings/booking-requests/actions.ts` call `canManageTeamInvitesAndRoles(membership.role)` and then write with the service role.

## Policies

Reads stay on the previous predicates. `tenant_service_templates_member_read` is unchanged. `tenant_instant_booking_offers_member_all` was `FOR ALL`, so `0184` replaces it with `tenant_instant_booking_offers_member_read` using the same `USING` clause: an active member, or a platform admin with a live support session.

Writes use `is_tenant_office_member` (active owner or admin of that workspace) or a platform admin with a live support session. Service role still bypasses RLS. `user_metadata` is not read.

App writes already use `createAdminClient()` after the owner/admin check, including catalog seed in `lib/tenant/jobTypeCatalog.ts` and `import_tenant_services`. No user-scoped client writes these two tables.

## Related tables left unchanged

The same member-write gap on `tenant_service_zones`, `tenant_instant_booking_zone_coverage`, and `tenant_operational_settings` is closed by `0186_quote_invoice_settings_write_rls.sql`. See `docs/agents/quote-invoice-settings-write-rls.md`.

RLS smoke: `supabase/tests/rls/job_type_booking_offer_writes.sql`.
