# Public no-add-ons comparison

`/no-add-ons` (`app/marketing/no-add-ons/page.tsx`) is the marketing page for plan-included features. It is linked from pricing, the compare hub, the marketing footer, and `app/sitemap.ts`. Product wording: `docs/product/no-add-on-comparison.md`.

## Team-size price

`lib/marketing/teamSizeMonthlyPrice.ts` prices a whole number of cleaners.

- Clean Scheduler is the cheapest `MARKETING_PLAN_ORDER` plan whose `includedFieldSeats` covers that count (`null` is unlimited). The dollar amount is `monthlyPriceUsd`. Office seats are not part of the slider. There is still no per-user fee.
- Competitor list prices live only in `lib/marketing/competitorListPrices.ts`, with `checkedOn` and `sourceUrl` per vendor. The estimator may add a published extra-user fee on top of a published user tier. It must not use annual prices, commitment prices, promotions, or `unpublishedTeamSizePlans`.
- Jobber at 16 or more users is `Custom quote` because the snapshot says contact sales. Do not extend Core with `$29` past 15.
- Housecall Pro Basic and Essentials do not publish an extra-user price. A team those cards do not cover uses MAX, which does publish `$35` per extra user after 8.
- ZenMaid Pro is `baseMonthlyUsd` plus `perUserMonthlyUsd` times the team size (`$39 + $14`), through 20 people. Above that the calculator says 20+, so the cell is `Custom quote` (`20+ team: contact ZenMaid`). Starter (`$19 + $4`, 40 appointments a month) and Pro Max (`$49 + $24`, coming soon) stay `offered: false`. Do not show those formulas on the slider.

The footnote date is `competitorListPriceCheckedOnLabel()`. The feature-table “as of” string uses the same helper.

## Clean Scheduler feature cells

`lib/marketing/noAddOnComparison.ts` reads `PLATFORM_TIER_ENTITLEMENTS`. Do not hardcode plan prices or which tier includes a feature.

- Monthly price and annual-effective rates come from `monthlyPriceUsd` and `annualEffectiveMonthlyUsd`.
- There is no per-user fee. Office and field seats come from the plan limits.
- Route optimization is `routeReoptimization` (Pro). Multi-cleaner dispatch is `multiCleanerDispatch` (Business and Pro). Online booking is `publicBookingRequest` (all paid plans).
- `comparisonCellKind` adds a check only for those short inclusion answers, and a dash only for `Not included`. “Varies, see their site” stays prose.
- Prepaid text packs stay the only extra charge. Copy uses `TEXT_PACKS` and `TEXT_PACK_PLAN_MESSAGE`.

## Competitor feature cells

Confirmed on the public pages and shown with source links. Re-checked 2026-12-14; the figures below were unchanged:

- Jobber (https://www.getjobber.com/pricing/): Core $49/mo billed monthly, or $29/mo billed annually. Extra users $29/mo each. The feature-table monthly cell still says other plan prices vary. The slider is where a specific headcount is priced. Feature rows other than price say “Varies, see their site.”
- Housecall Pro (https://www.housecallpro.com/pricing/): Basic $79/mo, Essentials $189/mo, and Max $329/mo. Billed annually those cards show $59, $149, and $299 per month. Route optimization is listed on Max. Max also says 8 users included and $35/mo per additional user. Basic says 1 user included and Essentials says 5, and those cards do not state an extra-user price. Promotional “50% off for 3 months” prices are omitted. Other Housecall Pro feature rows say “Varies, see their site.”

The page disclaimer says those public prices may change.
