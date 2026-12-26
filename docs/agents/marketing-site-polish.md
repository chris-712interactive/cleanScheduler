# Marketing site polish

Public marketing layout on `/`, `/pricing`, `/sign-in`, and `/help`. No migration. Auth, session, cookies, prices, and tenant portal pages stay unchanged.

## Pricing cards

`PricingTierCard` feature lists use `align-content: start` so a shorter Starter list keeps the same tight gap as Business and Pro. The card CTA stays pinned with `margin-top: auto`.

## Pricing intro

`/pricing` keeps the existing plan facts in two short sentences, then a separate line for the no-add-ons comparison and the New Business Launch Program. Prices and tiers are unchanged.

## Homepage SMS visual

The SMS showcase no longer reuses `/marketing/feature-schedule-mobile.png` (that asset is the reschedule-requests screen). `components/marketing/SmsPreview.tsx` shows visit-reminder, quote-sent, and invoice-overdue copy aligned with `renderSmsBodyFromPayload`. No customer names or phone numbers.

## Plan-tier labels

Homepage feature bullets that name a plan (`Business+`, `Pro plan`) keep the feature text on the checklist and render the plan as an inline pill. Section-level `tierBadge` pills stay under the list. `.copy` is a grid, so `.eyebrow` and `.tierBadge` use `justify-self: start` and `width: fit-content` or the pills stretch into full-width bars.

## Homepage FAQ

`MARKETING_HOME_FAQ` is eight questions on `/`. The full `MARKETING_FAQ` list, including owner pain questions, stays on `/help/faq`. The homepage links there with **See all questions**. Homepage JSON-LD uses the visible short list.

## Sign-in card

`SignInForm` keeps password, passkey, and Google handlers. Layout only: one **or continue with** divider, then passkey (when shown) and Google, then the free-trial link at the bottom of the card.

`/sign-in` shows `MarketingLogo` linked to `/` above the card so visitors can return to the public site without using the footer link. `/forgot-password` uses the same brand bar. See `docs/agents/public-conversion-flow-ux.md`.

## Help Center grids

`.grid` in `components/marketing/help/help.module.scss` is one column on small screens and two columns from the `md` breakpoint. Four hub cards form a 2×2. The two General cards sit on one row.
