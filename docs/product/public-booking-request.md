# Public booking request form

**Status:** Shipped (MVP)  
**Tier:** All plans (`publicBookingRequest`)  
**Migration:** `0084_public_booking_request.sql`

## What it is

A lite public **quote / booking request** form at `https://{tenant-slug}.{apex}/book` (also `/request`). Submissions create `tenant_marketing_leads` rows with `source = quote_request` and email the office.

This is **not** the only public booking mode. Settings → Online booking can turn the page off, switch it to instant self-booking, or use hybrid. See `docs/product/instant-online-booking.md`. Instant booking that does not require a deposit or a saved card shows this same request form, and that submit is accepted. Hybrid shows this request form unless the signed-in customer of that company is allowed to instant book.

A honeypot field drops bot posts. The same email can send 5 requests an hour, and the same IP address can send 5 an hour. When `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are both set, the form also requires a Cloudflare Turnstile check.

City, State, and ZIP sit in one row on a wide screen and stack on a phone. Preferred time offers Morning, Afternoon, Evening, and a single Flexible choice. Name, email, and the help message are required and marked with `*`. Optional bedrooms, bathrooms, and approximate square feet help the office quote. After a successful submit the page shows a confirmation summary and **Submit another request** instead of a blank form.

## Tenant setup

1. Settings → **Online booking** — choose Off, Request only, Instant booking, or Hybrid
2. Settings → **Leads** — review submissions (same inbox as CMS contact forms). Each lead shows the full street address. **Create quote** opens a prefilled quote.

## Key files

| Layer         | Path                                                                      |
| ------------- | ------------------------------------------------------------------------- |
| Public page   | `app/book/page.tsx`                                                       |
| Submit action | `app/book/actions.ts`                                                     |
| Proxy routing | `proxy.ts` (`/book` on tenant host → `kind: site`)                        |
| Settings      | `app/tenant/settings/booking-requests/`                                   |
| Leads         | `app/tenant/settings/website/leads/page.tsx` (ungated for booking OR CMS) |

## Out of scope

Embeddable iframe widget, bedroom/bath pricing calculator, auto-scheduling onto visits, custom domain for the lite form alone (use CMS unified domain on Pro for branding elsewhere).
