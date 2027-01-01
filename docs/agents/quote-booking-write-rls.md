# Quote pipeline, acceptance, and instant booking write RLS

Migration `0189_quote_booking_write_rls.sql` is not applied from an agent. The parent applies it. Until it is applied, any active workspace member can still insert, update, or delete `tenant_quote_pipeline_stages`, `tenant_quote_acceptance_snapshots`, `tenant_quote_acceptance_e_signatures`, `tenant_instant_bookings`, and `tenant_instant_slot_tokens` through a user-scoped database client.

## App writes

Every app write of these tables uses the service role after a membership, portal, or public-booking check.

- Pipeline stages: `app/tenant/settings/quotes-pipeline/actions.ts` requires owners and admins, then writes with `createAdminClient()`. `ensureTenantQuotePipelineStages` and quote create/save RPCs also write as service role or security definer.
- Acceptance snapshots: no app insert. The `tenant_quotes_05_acceptance_snapshot` trigger is security definer and writes the row when a quote first becomes accepted. Customer accept and office status changes update the quote with the service role.
- E-signatures: `app/customer/quotes/actions.ts` inserts and, on a failed accept, deletes with `createAdminClient()` after the customer portal identity check.
- Instant bookings: public `/book` hold, checkout, confirm, review, arrival size, upcoming authorization, and founding-card shutdown all write with the service role. `hold_instant_booking` and `finalize_instant_booking` are security definer and executable only by `service_role`.
- Slot tokens: `app/book/instantActions.ts` inserts and deletes with `gated.admin`.

No user-scoped client writes these tables. Tightening RLS to `is_tenant_office_member` therefore matches the 0186 pattern without inventing a database permission helper. Customer-portal signing and public booking keep working because those paths never present a user JWT to PostgREST for these writes.

## Policies

Member reads stay on the previous predicates. `tenant_quote_pipeline_stages_member_all`, `tenant_instant_bookings_member_all`, and `tenant_instant_slot_tokens_member_all` were `FOR ALL`, so `0189` replaces each with a `SELECT` policy using the same `USING` clause: an active member, or a platform admin with a live support session. Snapshot and e-signature member reads are unchanged.

Writes use `is_tenant_office_member` (active owner or admin of that workspace) or a platform admin with a live support session. Service role still bypasses RLS. `user_metadata` is not read.

Cleaners, viewers, inactive members, other workspaces, and customer-portal users cannot write these rows through a user-scoped client. Owners and admins of the same workspace can.

## Related tables

The earlier member-write gap on quotes, invoices, zones, and operational settings is closed by `0186_quote_invoice_settings_write_rls.sql`. See `docs/agents/quote-invoice-settings-write-rls.md`.

RLS smoke: `supabase/tests/rls/quote_booking_writes.sql`.
