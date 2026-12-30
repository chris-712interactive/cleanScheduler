# Quotes and invoices CSV import

Owners and admins import open quotes at `/quotes/import` and unpaid invoices at `/billing/invoices/import`. Quote import needs `quotes.manage` and `customers.manage`. Invoice import needs `billing.manage` and `customers.manage`. The tenant id always comes from membership.

Writes use `createAdminClient()` after that check, then `import_tenant_quotes_invoices`. Preview and commit both re-parse the file. Loads are keyset-paged by id. Lookup errors throw. Confirm ignores a second click while a commit is in flight. Batches are 500 documents. A later failed batch reports what was saved so the same file can be uploaded again.

Customer match reuses the schedule import matcher: `customers.external_ref`, then email, then phone plus last name, then full name plus service street. Properties match street and ZIP, or the only property. Import never creates customers. Quote eligibility and consultation rules still apply. A consultation block offers the quote as a draft, unchecked.

Jobber quote totals stay in `lib/tenant/billingImport/jobberQuoteTotals.ts`. A Jobber quote with tax or a discount is flagged, left unchecked, and explained in preview with the exact total that will be imported. The office can check the row after that review.

Housecall Pro `Due` maps to the remaining balance only. Date-only import values are stored at noon UTC. A matched customer with no property can receive a document when the row has no address.

Imported invoices insert `amount_paid_cents` 0, then one historical `tenant_invoice_payments` row with `is_imported_payment`. The payment trigger updates the balance. Those historical payments are excluded from collections, year-end cash, reports hub money collected, and bank-match payment candidates. The transactions list still shows them, labeled imported, and leaves them out of the collected total. Later payments collected in cleanScheduler behave normally, including cash reports, and still stay out of QuickBooks because the invoice is imported.

QuickBooks triggers and `enqueue_quickbooks_backfill` skip imported invoices and every payment on them. Automatic reminders skip imported invoices until `imported_reminders_enabled` is on. Until `0185` is applied, import fails closed and reminder or report reads fall back to the old queries.

Quote revisions copy import markers with `tenant_quotes_copy_imported_markers`. The unique index applies only to the original imported version (`supersedes_quote_id` is null).

Apply `0185_quotes_invoices_import.sql` by hand. Do not apply it from an agent.

Local-stack coverage: `tests/local-stack/billing-import.spec.ts`. RLS smoke: `supabase/tests/rls/quotes_invoices_import.sql`.
