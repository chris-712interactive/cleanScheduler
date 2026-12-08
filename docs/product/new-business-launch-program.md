# New Business Launch Program

One newly registered cleaning business each month can receive six months of the Starter subscription at no charge. The working name lives in `NEW_BUSINESS_LAUNCH_PROGRAM_NAME` (`lib/programs/newBusinessLaunch.ts`). Public pages, admin labels, the confirmation email, and the Stripe coupon name read that constant.

The program terms on `/programs/new-business-launch/terms` are a **draft for owner and lawyer review**. Do not treat them as counsel-approved. The page says so.

## Public pages

| URL                                            | Index                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `/programs/new-business-launch`                | Yes. Title, description, canonical, Open Graph, Twitter, Organization and FAQPage JSON-LD. |
| `/programs/new-business-launch/apply`          | Yes. The form is separate from the program page.                                           |
| `/programs/new-business-launch/terms`          | Yes.                                                                                       |
| `/programs/new-business-launch/apply/received` | No. `noindex` on this confirmation page only.                                              |

The program page, apply page, and terms are in the sitemap. Robots allow `/programs/`. The footer, marketing nav, and pricing page link to the program. Selection copy says the review is a merit rubric, not a random drawing.

## Eligibility and the form

The business must be registered with a U.S. state or the District of Columbia within the last 12 calendar months, including the anniversary day. Future dates are rejected. The check is server-side (`isFormationDateEligible`).

Fields: legal name, state, formation date, registration number, optional EIN, owner name, email, phone, city, services, plans and community impact, and a required proof file. Proof is PDF, JPG, or PNG, at most 5 MB. The server sniffs the file bytes and checks that the extension matches.

A honeypot field (`company_url`) returns the confirmation page without saving or emailing. Rate limits use `consume_public_rate_limit`: 10 submissions per hour per IP and 3 per day per email. One open application (anything except rejected) per email and per registration number in a UTC month. The unique indexes are the backstop if two requests race.

The confirmation email goes through `sendTransactionalEmail`. `OUTBOUND_SUPPRESSED` stops the provider call. A suppressed or failed send still keeps the application. Nothing else is emailed to the applicant.

## Rubric

Each score is 1 to 5, plus notes.

| Criterion    | What it measures                                                 |
| ------------ | ---------------------------------------------------------------- |
| Need         | Whether the free months change whether the business can operate. |
| Plan quality | Specific services, pricing, and the next six months.             |
| Local impact | Jobs, households, or commercial accounts in that city.           |

A winner requires a saved score. The database allows one `winner` row per `cycle_month`.

Statuses: submitted, verified, rejected, winner, alternate.

## Admin

Platform admins only (`requirePlatformAdmin`). Sales does not see the nav item.

- List: `/programs/new-business-launch` on the admin host, filtered by month.
- Detail: score, status, and a proof link. The proof route creates a signed URL that lasts 120 seconds. The bucket `launch_program_proofs` is private. There is no anon or authenticated storage policy.
- Award: enter the workspace slug. If that workspace has a Stripe subscription, the coupon is attached to it. Otherwise a one-time promotion code is created and later attached when that workspace checks out on Starter.
- Impact: `/programs/new-business-launch/impact` and `.../impact/export` (CSV). The CSV prefixes cells that start with `=`, `+`, `-`, `@`, or a tab.

Applying the award inserts a pending claim row first. Stripe runs only after that insert wins. The Stripe call uses an idempotency key from the application id. A Stripe error deletes the pending row and tells the admin to try again. A second click while the claim is still pending does not create another promotion code. One completed award per application and per workspace. The coupon must list only the Starter product. A subscription that is not on Starter is refused.

Check-ins at 6 and 12 months are entered by an admin: jobs added, customers served, and whether the workspace was still active and subscribed. Before the milestone date the report says Pending. After the date, a saved check-in is the snapshot. If nobody has entered it yet, the report shows the current workspace state and leaves jobs and customers blank.

## Stripe

Coupon: 100% off, `duration: repeating`, `duration_in_months: 6`, limited to the Starter product.

`LAUNCH_PROGRAM_STRIPE_COUPON_ID` — optional. When set, that coupon id is retrieved (and created with that id if Stripe says it is missing and a Starter price is configured). When unset, the stable id is `cs_nblp_starter_6mo`. Do not set the variable in the repo or in Vercel from an agent. A coupon that already exists but is not 100% off for 6 months, or is not limited to only the Starter product, is refused.

The Starter price used to find the product is `resolvePlatformPriceId('starter')` (`STRIPE_PLATFORM_PRICE_STARTER_MONTHLY`, then the legacy Starter price ids). Tests pass a Stripe mock. They do not call Stripe.

After six months Stripe resumes the normal Starter price unless the business cancels. This app does not cancel for them.

Hosted dev keeps `OUTBOUND_SUPPRESSED=1`, so the award action refuses instead of writing a fake Stripe result.

## Database

Migration `supabase/migrations/0147_new_business_launch_program.sql`. It is not applied by this change. Apply it by hand on each database before the form or admin screens can save.

Tables: `launch_program_applications`, `launch_program_scores`, `launch_program_awards`, `launch_program_checkins`. RLS is enabled and forced. `anon` and `authenticated` have no grants. Server routes use the service role after the platform-admin check (the public submit route has no signed-in user, so it uses the service role only to insert the application and the proof).

## Grant metrics

Use the impact CSV for a community business-development grant:

- Applicants per cycle
- Winner legal name and email
- Award start and end (six months)
- Whether the winner was still active and subscribed at 6 and 12 months
- Self-reported jobs added and customers served at those check-ins

Active means the workspace is still on and billing is not canceled. Subscribed means a Stripe subscription id is present and billing status is active, past due, or trialing. The check-in freezes those answers when an admin saves them.
