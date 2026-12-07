# Quality and profit

Owners and admins open Reports → Quality and profit, or `/reports/quality`. Pick a date range.

The summary shows:

- Revenue: invoice payments recorded in the range
- Quote close rate: quotes accepted divided by quotes that are sent, accepted, declined, or expired. Drafts are not included. The quotes were created in the range. There is no separate sent date on a quote.
- Complaints and re-cleans logged from a visit
- Refunds recorded in Stripe for the workspace

The same numbers are listed per client. Per cleaner, revenue from a visit is split evenly across the cleaners assigned to that visit. Complaints and re-cleans follow the cleaner the office picked. Quote close rate stays on the client, because a quote is not assigned to a cleaner.

On a visit, owners and admins can log a complaint or a re-clean and optionally attribute it to an assigned cleaner.

Apply `supabase/migrations/0145_visit_quality_events.sql` by hand before logging. Refunds already live on `tenant_stripe_refunds`.
