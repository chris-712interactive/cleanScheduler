# Platform sales commissions

**Status:** Implemented  
**Audience:** Platform admins and the **sales** closer role (`admin.<apex>`)  
**Related:** [platform-sales-pipeline.md](./platform-sales-pipeline.md)

## Purpose

Give the founder and each commission-only sales rep the same record of what the rep earned and was paid. The app never moves money. Payouts are manual.

## Credit

The sales rep assigned to a lead gets credit for its linked workspace. Credit locks when the lead moves to **Won**, or when the first successful platform payment arrives, whichever is first. Later lead edits or reassignment do not change credit. Only an admin can correct it, with a reason.

Leads owned by an admin, or unassigned, earn no commission. Won, trials, and admin-granted plans earn nothing by themselves. A self-serve signup earns nothing unless a sales rep already owned the lead, or an admin assigned that lead to a sales rep before the first payment.

## Calculation

- **Year one:** 25% of money actually paid to Clean Scheduler during the 12 months from the first successful payment, after discounts and excluding sales tax.
- **Residual:** 10% of the list monthly price for up to 24 paid months, starting with the first paid month. The residual overlaps year one. Yearly plans still use the list monthly price.
- **Founding customers:** same rates. Year-one uses what they actually pay. During half-price months the residual is 10% of the discounted monthly price, then the normal list amount at full price.
- $0 invoices, failed payments, text packs, and payments cleaning companies collect from their own customers earn nothing.
- Amounts are gross before Stripe fees.

Commission is visible immediately as pending and becomes payable 30 days after the Stripe payment succeeds.

## Clawbacks and cancellation

Full or partial refunds and chargebacks add proportional negative entries for both commission types. A dispute won later restores the amount. Paid statements stay unchanged; the deduction goes on the next statement.

When the subscription ends, future residuals stop. A scheduled cancellation keeps residuals through the paid period. Overdue or paused accounts earn no residual until paid. Resubscribing keeps the original dates. Early cancellation reverses only commission tied to refunded money. An admin can add an explained adjustment for anything else.

## Statements

One itemized statement per rep per calendar month (Eastern time): company, date, payment, rate, and commission. An admin marks it **owed → approved → paid**, recording the payment date and reference. Monthly payout is by the 10th of the next month.

Reps see and export only their own statements. Admins see and export everyone's.

## Schema

Migration `0194_platform_sales_commissions.sql`. Apply it by hand. Do not apply it from an agent. Tracking starts at launch. Existing past payments are not backfilled automatically. The operator script `scripts/backfill-platform-commissions.mts` is dry-run by default.
