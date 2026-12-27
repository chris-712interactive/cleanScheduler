# Quote board return, send draft, and resend

Group A quote-office fixes. No migration.

## Return to the board

A successful create (draft or send) leaves the wizard for `/quotes`. **Back** is hidden on the first wizard step. A successful edit save does the same. Validation and save errors stay on the form. Create warnings still travel as `?notice=` codes and render on the quotes board through `quoteSaveNotice`. When consultation is required and **Send to customer** cannot send, create stores a draft and returns `quote-consultation-draft` instead of leaving the filled wizard unsaved.

The wizard mints its idempotency key with `createBrowserUuid` in `lib/tenant/quoteCreateIdempotency.ts`. Local tenant hosts are `http://<slug>.lvh.me`, where `crypto.randomUUID` is missing, and calling it crashed `/quotes/new`.

The local-stack spec fills the visible `#quote_title` and `#edit_quote_title` inside `#main`. A leftover hidden streaming copy can share those ids. Details: `docs/agents/local-qa-stack.md`.

## Send a draft

Draft quotes show **Send to customer** on the quote page and on the board card. The action is `sendDraftTenantQuote` in `app/tenant/quotes/actions.ts`. It requires `quotes.manage`, only accepts `draft`, then uses `moveTenantQuoteStatus(..., 'sent')` so the consultation gate, status write, email, SMS, and webhook stay on the existing send path. Success returns to `/quotes` from the quote page. The board refreshes in place. A notify failure stays visible and does not pretend the send finished.

## Resend a pending quote

**Resend quote** shows only for `sent` quotes that are not locked, accepted, declined, expired, or superseded. `resendTenantQuote` checks `quotes.manage` and those status guards, then `resendQuoteDelivery` in `lib/tenant/quoteResendDelivery.ts`. Delivery uses the same email, SMS, webhook, and outbound-suppression helpers as the first send. It inserts a fresh create-request key so `claim_quote_channel_send` can lease the resend without a schema change. Provider keys include the attempt id so Resend and sent.dm do not collapse the resend into the original send. Status and `version_number` stay unchanged.

Resend does not create a version. Editing an already-sent quote is a separate path: see `docs/agents/pending-quote-versioning.md`.
