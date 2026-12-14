# Plan tiers, not add-ons (T6a)

Session notes for removing add-on purchase language and recording routing on Starter, Business, and Pro.

## Decisions

- Clean Scheduler does not sell feature add-ons. A blocked feature says which plan includes it: `This feature is included in the <Plan> plan. Upgrade your plan to use it.` A limit says the current plan cap and to upgrade the plan. The only prepaid extra is a text pack (1,000 SMS segments for $15, or 2,500 for $35). UI copy says text pack, never add-on.
- There is no add-on flag, SKU, or grant in `lib/billing/entitlements.ts`. Nothing new is turned on except the routing flags below. T6 checks `dayMap` on `/schedule/map` before pins load. Every current plan, including the trial, includes that flag, so the page does not show an upgrade sentence.
- Routing flags (prices unchanged at $39 / $129 / $299):

  | Flag                        | Starter | Business | Pro | Trial |
  | --------------------------- | ------- | -------- | --- | ----- |
  | `dayMap`                    | yes     | yes      | yes | yes   |
  | `singleCleanerStopOrdering` | yes     | yes      | yes | yes   |
  | `multiCleanerDispatch`      | no      | yes      | yes | no    |
  | `routeReoptimization`       | no      | no       | yes | no    |
  | `multipleStartLocations`    | no      | no       | yes | no    |
  | `driveTimeReports`          | no      | no       | yes | no    |

- `minimumTierForFeature` is derived from `PLATFORM_TIER_ENTITLEMENTS`, lowest of Starter, Business, Pro. The free trial is not a minimum tier.
- Stop order from #282 is owner/admin only and reads `route_sequence` with a fallback when migration `0130` is absent. `singleCleanerStopOrdering` is on for every plan, including the trial. The apply action and the solver still check the flag before the engine. Drive time appears only when the self-hosted engine answers. Otherwise the screen stays straight-line. Suggest dispatch is the Business flag `multiCleanerDispatch`. Starter and the trial see the upgrade sentence. See `docs/agents/dispatch.md`. Pro re-optimize, start locations, and the drive-time report use the three Pro flags. See `docs/agents/pro-routing.md`. The pricing page and comparison matrix list the same flags. See `docs/agents/routing-entitlements.md`. The public `/no-add-ons` page uses the same entitlements for the Jobber and Housecall Pro table and for the team-size price slider. See `docs/agents/no-add-ons-page.md`.
- `UpgradeOrAddOnModal` still has that file name. The dialog only links to `/billing` with “Upgrade plan.” Renaming it would touch every caller for no user-facing change.
- `tenant_addons` and `plan_features` were never migrated. Do not add them. Visit “add-on” amounts (`coverage_addon_invoice_id`, quote home add-ons, consultation add-ons) are cleaning extras on a job, not platform features. Leave those words.
- Starter field seats are 6. Office seats stay 2 / 2 / 10 (Starter, Business, Pro). Business field seats stay 10. Pro field seats stay unlimited. The trial stays at 8 field seats. See `docs/agents/starter-field-seats.md`.
- Seat and active-customer caps are hard limits. The invite or customer create stops, and the message tells the owner to upgrade. The retired $9-per-seat and $5-per-100-customer charges are not products. Do not add a Stripe item for them. `service_plans.overage_amount_cents` is the price of an extra clean on a customer service plan. Leave that.

## Ambiguous, left unmapped

- Hiring SMS for Business is decided: 100 applicant SMS segments a month, then text packs. Pro applicant texts use the Pro allowance. Texting requires billing status `active`.
- Background-check vendor ordering. Not on a plan until a vendor agreement exists.
- Inbound / two-way SMS. Still a non-goal.

## Tests

- Vitest: `lib/billing/entitlements.test.ts` covers the routing matrix, the feature sentence, and the limit sentence.
- Local-stack Playwright: the `@example.test` business owner opens `/schedule/map` (heading “Day map”, no upgrade heading) and `/settings/operations` (Pro SMS panel plus the billing link). The panel itself must not say “add-on.” The rest of Operations still lists consultation “Add-ons,” which are cleaning extras, not a platform purchase. The seeded plan is Business, so SMS is the simple gated path.
