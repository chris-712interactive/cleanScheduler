# Tenant service and pricing import

**Status:** Implemented (2026-12-29) — Jobber, Housecall Pro, and generic CSV at `/settings/services/import`. Owners and admins.  
**Audience:** Tenant owners and admins  
**Related:** Job types (`/settings/services`), online booking (`/settings/booking-requests`), schedule import (`/schedule/import`)

## Purpose

An owner or admin moving to cleanScheduler can import services, prices, and durations before the schedule import. Imported job type names then supply default durations for later visit rows.

## What the office sees

1. Open **Import services** on Job types, Online booking, or Schedule import.
2. Upload a Jobber price book, a Housecall Pro Services export, or the generic template.
3. Choose a default property kind. An optional column can override it per row.
4. Preview every row: new job types, linked built-in types, inactive offers, skipped rows, and remaining custom-type slots. Each valid row can be unchecked.
5. Confirm. Re-uploading the same file creates no duplicates.

Imported booking offers stay inactive. The owner publishes them later in Online booking. Import does not send email, SMS, or webhooks.

## Plans

Custom job types stay Pro only, with the existing 50-row cap that counts inactive rows. Starter, Business, and trial workspaces can link a matching built-in job type or import an inactive booking offer. They cannot create a custom job type from the file.

## Pricing

Flat and hourly amounts are stored on the job type. Square-foot and bedroom/bathroom amounts are stored on the linked inactive offer. Job types show the saved price, including square-foot and bedroom/bathroom rates, and the description. Offer-only imports appear on Job types with their prices. Choosing a job type on a new quote fills an empty price: flat amount, hourly rate times duration, square-foot rate through the existing calculation, or bedroom/bathroom price when the property has those details, including half bathrooms. Missing details leave the price blank with a hint. Existing quotes and visits stay unchanged.

A blank duration uses 120 minutes and is flagged. Hourly rows, $0 rows, durations under 15 minutes, and durations over 12 hours create the job type only. Jobber Material rows are skipped. Housecall Pro `each` maps to flat. Housecall Pro `Industry` is ignored. The default property kind starts on commercial for a commercial-only workspace.

## Re-import

Match order is imported service id for that workspace and source, then trimmed case-insensitive name and property kind. Matched rows are skipped, including inactive ones. Nothing is reactivated, deleted, or repriced. A conflicting imported id or an ambiguous name is skipped and listed in the error CSV. Identical duplicates in the file keep the first row. Conflicting duplicates skip every row with that name or imported id. On an empty catalog, preview shows a built-in name such as Standard cleaning as a link, matching commit.

## Out of scope

Add-ons and materials, frequency discounts, per-service tax, costs and margins, images, checklists, zones, subscription plans, Excel uploads, API or QuickBooks imports, extracting a catalog from booking history, and updating prices on re-import.
