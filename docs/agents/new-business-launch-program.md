# New Business Launch Program

The public name is `NEW_BUSINESS_LAUNCH_PROGRAM_NAME` in `lib/programs/newBusinessLaunch.ts`. Change it there only.

## Decisions

- One UTC calendar month is one cycle (`cycle_month` is the first of that month). Selection is scores, not a drawing. One `winner` per cycle is a partial unique index plus the admin action.
- Open means any status except `rejected`. That email and registration number cannot apply again until the row is rejected or the next month starts.
- Proof files go in the private bucket `launch_program_proofs`. The admin proof route redirects to a 120-second signed URL created with the service role. There is no public storage policy.
- The confirmation email is `sendTransactionalEmail` only. Suppression and a failed send do not roll back the application. No other applicant mail.
- The Stripe coupon is 100% off, repeating, 6 months, limited to the Starter product. Stable id `cs_nblp_starter_6mo` unless `LAUNCH_PROGRAM_STRIPE_COUPON_ID` is set. Do not set that variable from an agent. Tests mock Stripe.
- An existing Starter subscription gets `subscriptions.update` with that coupon. Any other plan is refused. No subscription gets a one-time promotion code. Starter checkout attaches that promotion code id. The award row is inserted as `pending` before Stripe, then updated. A Stripe error deletes that pending row. The Stripe idempotency key is `launch-award-` plus the application id. A repeat click returns the completed row and does not call Stripe. A second in-flight call sees the pending row and does not create another promotion code.
- `OUTBOUND_SUPPRESSED` refuses the award action. The suppressed Stripe client would throw on `subscriptions.update` and invent a promotion code. The action stops before that.
- When `NEXT_PUBLIC_APP_ENV` is `local` and `getStripe()` is null, the award uses `localLaunchStripeDouble`. That object stays in memory and does not call Stripe. The local stack uses it for the Starter fixture that has no subscription, which records one promotion-code award row.
- Terms on the public page are the Official Rules (skill-based award, not a drawing). The product doc points at that page.
- Migration `0147_new_business_launch_program.sql` is not applied from an agent. RLS is on and `anon` / `authenticated` have no grants. `platformAdminFixtureBlock` is unchanged. The local-stack platform admin (`platform.admin@example.test`, `app_role` `super_admin`) is only for the admin console. It is not a tenant RLS fixture.

## Files

- Public: `app/marketing/programs/new-business-launch/`
- Admin: `app/admin/programs/new-business-launch/`
- Domain: `lib/programs/`
- Spec: `docs/product/new-business-launch-program.md`
