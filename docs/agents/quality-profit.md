# Quality and profit

Product copy is `docs/product/quality-profit.md`.

## Decisions

- Complaints and re-cleans did not have a table. `tenant_visit_quality_events` (migration `0145`) stores them. Refunds stay on `tenant_stripe_refunds`. Revenue stays on `tenant_invoice_payments`.
- Close rate is accepted / non-draft quotes created in the range. `tenant_quotes` has `accepted_at` and no `sent_at`. Drafts are excluded. A quote accepted in a later month still counts as sent in the month it was created.
- Cleaner revenue is an even split of a payment whose invoice points at a visit. A payment with no visit stays on the client only. Quotes are not split onto cleaners, so cleaner rows have a null close rate.
- The page is owner and admin only (`hasMinimumTenantRole` admin). The log action checks the same role, then writes with the service role and filters `tenant_id`. `is_tenant_office_member` is security definer so RLS can read membership role. Authenticated cannot insert.
- The loader treats a missing `tenant_visit_quality_events` table as zero events so the page can render before the migration is applied. Logging fails closed and does not throw to the visit page.
