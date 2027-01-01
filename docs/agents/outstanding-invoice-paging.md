# Outstanding invoice paging

`lib/billing/outstandingInvoices.ts` and `lib/reports/outstandingBalancesReport.ts` read `tenant_invoices` in pages of 1000, ordered by id, scoped to the tenant. A workspace with more than 1000 open invoices now contributes every remaining balance to the dashboard, billing hub, reports hub, accounting summary, and outstanding-balances report.

Query errors throw. They no longer return a zero or empty total.

The outstanding-balances report still loads the customer identity through the invoice join on each page. It does not pass a long id list.

## Same limit left unchanged

These reads still stop at the PostgREST page size and are out of scope for this change: `lib/reports/invoiceAuditReport.ts`, `lib/reports/quotePipelineReport.ts`, `lib/reports/collectionsSummaryReport.ts`, `lib/reports/hubMetrics.ts` payment totals, `lib/tenant/dashboardMetrics.ts` paid-invoice totals, `lib/reports/revenueByServiceReport.ts`, `lib/reports/salesTaxSummaryReport.ts`, and `lib/reports/loadQualityProfitReport.ts`.
