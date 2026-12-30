# Open quotes and unpaid invoices import

**Status:** Implemented (2026-12-30) — Jobber, Housecall Pro, and generic CSV at `/quotes/import` and `/billing/invoices/import`.  
**Audience:** Tenant owners and admins  
**Related:** Customer import (`/customers/import`), quotes, invoices

## Purpose

An owner or admin moving from another system can bring over quotes still waiting on customers and invoices customers still owe. Customers and properties must already be in the workspace.

## What the office sees

1. Open **Import quotes** or **Import invoices**.
2. Upload a Jobber quotes or invoices report, a Housecall Pro estimates or jobs export, or the generic template.
3. Preview the matched customer and property, status, total, previous payments, remaining balance, and warnings. Uncheck rows you do not want. Download a formula-safe error CSV.
4. Confirm. Re-uploading the same file creates no duplicates.

Imported sent quotes appear in the customer portal right away unless the office saves them as drafts. Imported invoices are open for the remaining balance. Automatic overdue reminders stay off until an owner or admin turns them on for that invoice. Imported invoices, and every payment on them, stay out of QuickBooks and show **Not synced**.

## Amounts

The import keeps the exact total and remaining balance from the file. Quote lines are one flat amount. Invoice breakdowns are kept only when base, discount, and tax add up to the total. Jobber quote rows with tax or a discount stay unchecked because Jobber describes Subtotal and Total as amounts before taxes and discounts. Preview shows the exact total that will be imported, and the office can check the row after that review. That rule lives in `lib/tenant/billingImport/jobberQuoteTotals.ts` until a real export is reviewed.

Quotes with a collected deposit are skipped. Quotes that required a deposit are unchecked. Housecall Pro jobs without an Invoice Sent value stay unchecked. Notes from the old system are ignored.

## Out of scope

Paid or closed history, full payment histories, structured multi-row line items, Excel uploads, competitor APIs, QuickBooks imports, linking to imported visits or quotes, creating customers or properties, attachments, saved cards, Stripe objects, updating existing records on re-import, and bulk undo.
