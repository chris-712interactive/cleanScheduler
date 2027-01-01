# Outstanding invoice paging

`lib/billing/outstandingInvoices.ts` and `lib/reports/outstandingBalancesReport.ts` read `tenant_invoices` in pages of 1000, ordered by id, scoped to the tenant. A workspace with more than 1000 open invoices now contributes every remaining balance to the dashboard, billing hub, reports hub, accounting summary, and outstanding-balances report.

Query errors throw. They no longer return a zero or empty total.

The outstanding-balances report still loads the customer identity through the invoice join on each page. It does not pass a long id list.

## Other report reads

These reads now use the same `loadPagedTenantInvoiceRows` helper: pages of 1000, ordered by id, scoped to the tenant. Query errors throw instead of returning a zero or empty total. `lib/reports/loadQualityProfitReport.ts` catches that throw and returns the error message.

- `lib/reports/invoiceAuditReport.ts`
- `lib/reports/quotePipelineReport.ts`
- `lib/reports/collectionsSummaryReport.ts`
- `lib/reports/hubMetrics.ts` payment totals
- `lib/tenant/dashboardMetrics.ts` paid-invoice totals
- `lib/reports/revenueByServiceReport.ts` loads line items for the accepted quote ids in the date range, in chunks of 200, still paged.
- `lib/reports/salesTaxSummaryReport.ts` does the same for accepted quote line items.
- `lib/reports/loadQualityProfitReport.ts` loads invoices for the in-range payment ids. Assignee, customer, and cleaner lookups use chunks of 200 and are paged.
