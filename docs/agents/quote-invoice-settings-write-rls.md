# Quote, invoice, zone, and settings write RLS

Migration `0186_quote_invoice_settings_write_rls.sql` is not applied from an agent. Until it is applied, any active workspace member can still insert, update, or delete `tenant_quotes`, `tenant_quote_line_items`, `tenant_invoices`, `tenant_invoice_payments`, `tenant_service_zones`, `tenant_instant_booking_zone_coverage`, and `tenant_operational_settings` through a user-scoped database client.

## App writes

Every app write of these tables uses the service role after a membership check.

- Quotes and line items: `app/tenant/quotes/actions.ts` requires `quotes.manage`. MCP and tenant REST quote writes use the same service-role client. Customer accept and decline also use the service role.
- Invoices and payments: `lib/admin/tenantInvoiceActions.ts` and billing actions require `billing.manage`. Visit completion, Stripe webhooks, saved-card pay, and guest pay write with the service role.
- Service zones: `app/tenant/settings/service-zones/actions.ts` requires owners and admins.
- Zone coverage: `app/tenant/settings/booking-requests/actions.ts` requires owners and admins.
- Operational settings: most screens require owners and admins or `settings.operations`. Mileage settings also allow `mileage.manage_settings`. The inbound SMS number allows `messages.reply`. Those paths still write with `createAdminClient()`.

No user-scoped client writes these tables. Tightening RLS to `is_tenant_office_member` therefore matches the 0184 pattern without inventing a database permission helper. Custom roles with `quotes.manage` or `billing.manage` keep working because the app writes as service role.

## Policies

Member and customer reads stay on the previous predicates. `tenant_service_zones_member_all` and `tenant_instant_booking_zone_coverage_member_all` were `FOR ALL`, so `0186` replaces each with a `SELECT` policy using the same `USING` clause: an active member, or a platform admin with a live support session.

Writes use `is_tenant_office_member` (active owner or admin of that workspace) or a platform admin with a live support session. Quote writes still require a null `customer_id` or a customer in the same workspace. Service role still bypasses RLS. `user_metadata` is not read.

Customer invoice and payment reads (`tenant_invoices_customer_read`, `tenant_invoice_payments_customer_read`) are unchanged.

## Related tables

The same member-write gap on `tenant_quote_pipeline_stages`, `tenant_quote_acceptance_snapshots`, `tenant_quote_acceptance_e_signatures`, `tenant_instant_bookings`, and `tenant_instant_slot_tokens` is closed by `0189_quote_booking_write_rls.sql`. See `docs/agents/quote-booking-write-rls.md`.

RLS smoke: `supabase/tests/rls/quote_invoice_settings_writes.sql`.
