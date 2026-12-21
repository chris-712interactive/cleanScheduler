# Hybrid instant booking

Public `/book` can be **hybrid**: visitors and customers who are not allowed still send a request. A signed-in customer of that tenant with `tenant_customer_profiles.instant_booking_allowed` can use the existing instant-booking flow.

Migration: `supabase/migrations/0168_hybrid_instant_booking.sql`. Apply by hand after `0167`. Do not apply it from an agent.

## Eligibility

`lib/booking/hybridInstantBooking.ts` loads the session user, then `customer_identities.auth_user_id`, then `customer_tenant_links` for the host tenant. It does not look up the email typed on the form. That lookup would tell a visitor whether the address can instant book.

Instant mode is unchanged: anyone on `/book` can start the instant flow. Request and off are unchanged.

Hybrid confirm also requires the submitted email to match the signed-in customer's identity email.

A customer who signs in on the tenant host with `next=/book` stays on that host (`publicBookingReturnPath`). The session cookie is host-scoped, so sending them to `my.<apex>` would drop it.

## Permission writes

Owners and admins change the flag from the customer record through `updateCustomerInstantBookingPermission`. The general customer save does not write `instant_booking_allowed`. The migration trigger rejects a change from anyone who is not the table owner, the service role, or `is_tenant_office_member`. `UPDATE (instant_booking_allowed)` is revoked from `anon` and `authenticated`.

## Pitfalls

- Do not grant or infer eligibility from a posted email.
- Cross-tenant customers have no `customer_tenant_links` row for this host, so they stay on the request form.
- Until `0168` is applied, hybrid cannot be saved and a missing flag reads as off.
