# Quality and profit

Product copy is `docs/product/quality-profit.md`.

## Decisions

- Complaints and re-cleans did not have a table. `tenant_visit_quality_events` (migration `0145`) stores them. Refunds stay on `tenant_stripe_refunds`. Revenue stays on `tenant_invoice_payments`.
- Close rate is accepted / non-draft quotes created in the range. `tenant_quotes` has `accepted_at` and no `sent_at`. Drafts are excluded. A quote accepted in a later month still counts as sent in the month it was created.
- Cleaner revenue is an integer-cent split of a payment whose invoice points at a visit. `splitCents` gives each cleaner the floor and hands the leftover cents out one at a time, so the parts add up to the payment. A payment with no visit stays on the client only. Quotes are not split onto cleaners, so cleaner rows have a null close rate.
- Refunds use the same rule on the summary, the client rows, and the cleaner rows. A refund whose charge is on an in-range payment follows that payment's client and crew. Anything else, including a refund with no charge id, is an `Unattributed` row. Each table's refunds add up to the summary.
- Client ratings on this page are the per-cleaner average, the count, and recent scores at or below the office threshold. A missing `tenant_visit_ratings` table leaves those numbers empty and does not fail the page. See `docs/agents/visit-ratings.md`.
- The page is owner and admin only (`hasMinimumTenantRole` admin). The log action checks the same role, then writes with the service role and filters `tenant_id`. `is_tenant_office_member` is security definer so RLS can read membership role. Authenticated cannot insert.
- Blank dates use the default 29-day window. A value that is not a real calendar day, such as 2026-02-31, shows an error and does not query. A failed quote, payment, refund, event, invoice, assignee, or name query is shown on the page. It is not replaced with zeros.
