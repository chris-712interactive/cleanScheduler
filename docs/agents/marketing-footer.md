# Marketing footer

`components/marketing/MarketingFooter.tsx` is the public marketing footer. It is a left brand column and four link groups, then a bottom bar.

The brand column uses `MarketingLogo` (`/brand/logo.svg`), the tagline, a primary Start free trial button (`/start-trial`), a Sign in link (`/sign-in`), and the existing `FEATURED_BADGES` row. Badge rules stay in `docs/agents/marketing-review-badges.md`. Do not hotlink a badge image.

Link groups, in order:

- Product: Features, Pricing, Compare, No add-on fees, Crew scheduling, Online payments, Stripe integration
- Solutions: Residential cleaning, Commercial cleaning scheduling, Cleaning scheduling software, Win commercial accounts, Replace spreadsheet, New Business Launch Program
- Resources: Help Center, Guides for owners, FAQ, Why Clean Scheduler, Contact
- Trust & security: Security, Security Policy, Access Control, Compliance, TCR Compliance, Data Retention

The bottom bar is copyright plus `formatLegalBusinessAddress()` on the left, and Privacy Policy, Terms of Service, and SMS Terms on the right.

Every href that was in the old flat footer stays exactly once. The program name and path still come from `NEW_BUSINESS_LAUNCH_PROGRAM_NAME` and `NEW_BUSINESS_LAUNCH_PATH` in `lib/programs/newBusinessLaunch.ts`. Do not add a footer link that fetches a remote host. The local-stack suite fails on any non-local request.

Desktop is the brand column plus four groups. From the `md` breakpoint the groups are two columns and the brand stays above them. Narrower viewports stack the brand, then each group. Text is left-aligned.
