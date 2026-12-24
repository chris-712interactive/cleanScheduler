# Pending quote versioning

Saving edits to a **sent** quote creates a new `tenant_quotes` row. Drafts still update in place. Sending a draft still leaves that row as version 1.

## Save path

`updateTenantQuote` in `app/tenant/quotes/actions.ts` checks `pendingQuoteEditCreatesVersion`. Versioning runs only when the existing quote is `sent` and the saved status stays `sent`. Changing Status from `sent` to `draft` or `declined` updates that same row. For a pending quote that stays sent, the action inserts the next `version_number` in the same `quote_group_id`, copies the edited header and lines onto the new id, then sets `superseded_by_quote_id` on the prior row. The new id is the new customer link (`/quotes/{id}` on the customer portal). Delivery uses `resendQuoteDelivery`, so `OUTBOUND_SUPPRESSED` and the `0128` channel lease still apply. If that delivery fails or is suppressed, the save still returns the office to `/quotes?notice=quote-revision-notify` so the board can tell them to use **Resend quote**. A clean delivery still returns to `/quotes`.

A superseded row cannot be edited, sent, resent, accepted, or declined. `respondToCustomerQuote` rejects before it writes an e-signature. `applyQuoteStatusAndStage` and migration `0166` also reject an accept or decline on a superseded row. Invoice checkout rejects payment when the invoice `quote_id` points at a quote that was replaced before acceptance.

## Customer link

The earlier customer URL still opens for that customer. The page says the quote was replaced, hides Accept and Decline, and links to the newer quote only when that row is the same tenant, the same customer, and not a draft. Version history on that page is also limited to the viewed quote's `customer_id`, so a later version moved to another customer is not listed. It does not show another workspace's quote.

The local-stack spec fills the visible `#edit_quote_title` inside `#main`. A Next.js streaming leftover can keep a hidden copy of the quote page with the same id, and a bare id locator then fails strict mode. Details: `docs/agents/local-qa-stack.md`.

## Migration

`0166_pending_quote_revision.sql` adds a unique `(quote_group_id, version_number)` index, keeps supersede links inside one tenant and quote group, skips superseded rows in quote expiry, and makes `tenant_quote_save_with_line_items` refuse a superseded quote. Apply it by hand after `0165`. Do not apply it from an agent. Until it is applied, a pending edit can still insert the next version, but two concurrent saves can share a version number and a superseded save is enforced only in the app.
