# Visit completion extras and on-site payment

Field job completion lives in `app/tenant/schedule/CompleteVisitPaymentModal.tsx` and `completeVisitWithPaymentAction`. Billing stays in `lib/billing/completeVisitWithBilling.ts`. Completion reuses an existing invoice for the visit or quote. See `docs/agents/friction-sweep-blockers-2027-01-01.md`.

## Extra services

Quote add-on lines (library labels, `tenant_service_templates.kind = addon`, or a one-time line beside a base clean) show as a checklist. Every extra starts checked. Unchecking one drops it from the visit total and from the invoice line items. The quote row and its line items are not updated.

`lib/visits/visitExtraServices.ts` classifies the lines, rejects an id that is not on that quote, and recomputes the billed cents. When the job price equals the quote total, the remaining total uses `computeQuoteTotals` on the kept lines. The completion modal receives the same quote tax and discount fields, so the prefilled payment amount matches the server to the cent. Invoice line items include quote discount and exclusive tax when those apply, and a base-price-only visit stores one line equal to `amount_cents`.

Migration `0165_visit_completion_extras_payment.sql` stores the applied extras on the visit and the billed lines on the invoice. Apply it by hand. Do not apply it from an agent. Until those columns exist, completion still records the reduced invoice amount.

## Payment received

If the cleaner collected payment, the form offers cash, check, Zelle, card, ACH, and other, regardless of `preferred_payment_method`. Amount and a method-specific reference or note are required or optional as labeled. Server validation is `lib/visits/visitCompletionPayment.ts`: method enum, amount greater than zero and at most the job total and $100,000, reference at most 200 characters, check number required.

The payment row still uses `tenant_invoice_payments`. Check numbers stay in `check_number`. Zelle confirmations stay in `zelle_confirmation`. Other references go in `notes` and `completion_payment_reference`.
