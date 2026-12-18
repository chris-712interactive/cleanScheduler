# QuickBooks Online sync

Business and Pro workspaces can send customers, invoices, and payments to QuickBooks Online. A paused subscription cannot. Starter and the free trial cannot. QuickBooks does not send changes back. The owner connects QuickBooks from Settings → Integrations, then chooses the service item that should receive cleaning revenue. The page calls that item Cleaning services. The owner also chooses a taxable sales code and a non-taxable sales code from the QuickBooks company.

Retrying an invoice or payment sends that customer to QuickBooks first when the customer does not have a QuickBooks id yet. If that customer cannot be sent, the invoice or payment is marked failed and the error names the customer failure.

An invoice with sales tax sends the pre-tax amount and the taxable code, so QuickBooks can keep the same total. An invoice with no tax sends one line for the invoice total. If no non-taxable code is chosen, that line does not include a tax code. If QuickBooks changes the total, the sync list shows **mismatch** and the office can retry. A taxed invoice stays failed until a taxable code is chosen.

Edits in cleanScheduler update the same QuickBooks customer, invoice, or payment. A voided invoice is voided there. A refund is sent as its own QuickBooks refund. Nothing is created twice for the same cleanScheduler record.

Owners connect and disconnect. Owners and admins open the sync list, see synced, pending, failed, and mismatch counts, and retry a row. The error from QuickBooks is on that row.

The connect button stays hidden, and the page says Coming soon, until QuickBooks is configured for that deployment.
