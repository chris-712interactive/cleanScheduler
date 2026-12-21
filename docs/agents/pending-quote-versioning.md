# Pending quote versioning

Saving edits to a **sent** quote creates a new `tenant_quotes` row. Drafts still update in place. Sending a draft still leaves that row as version 1.

## Save path

`updateTenantQuote` in `app/tenant/quotes/actions.ts` checks `pendingQuoteEditCreatesVersion`. For a pending quote it inserts the next `version_number` in the same `quote_group_id`, copies the edited header and lines onto the new id, then sets `superseded_by_quote_id` on the prior row. The new id is the new customer link (`/quotes/{id}` on the customer portal). Delivery uses `resendQuoteDelivery`, so `OUTBOUND_SUPPRESSED` and the `0128` channel lease still apply. A successful save still returns the office to `/quotes`.

A superseded row cannot be edited, sent, resent, accepted, or declined. `respondToCustomerQuote` rejects before it writes an e-signature. `applyQuoteStatusAndStage` and migration `0166` also reject an accept or decline on a superseded row. Invoice checkout rejects payment when the invoice `quote_id` points at a quote that was replaced before acceptance.

## Customer link

The earlier customer URL still opens for that customer. The page says the quote was replaced, hides Accept and Decline, and links to the newer quote only when that row is the same tenant, the same customer, and not a draft. It does not show another workspace's quote.

## Migration

`0166_pending_quote_revision.sql` adds a unique `(quote_group_id, version_number)` index, keeps supersede links inside one tenant and quote group, skips superseded rows in quote expiry, and makes `tenant_quote_save_with_line_items` refuse a superseded quote. Apply it by hand after `0165`. Do not apply it from an agent. Until it is applied, a pending edit can still insert the next version, but two concurrent saves can share a version number and a superseded save is enforced only in the app.
