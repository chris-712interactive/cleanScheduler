# Plan comparison on the marketing site

`/no-add-ons` states that Starter, Business, and Pro include the features for that plan. Prepaid text packs are the only extra charge.

The team-size slider estimates a monthly list price for 1–20 cleaners. Clean Scheduler uses the cheapest plan whose field seats cover that count. Prices come from `PLATFORM_TIER_ENTITLEMENTS`.

Jobber and Housecall Pro use the published monthly user tiers in `lib/marketing/competitorListPrices.ts`, with one cleaner counted as one user. A team size the snapshot does not price says “Not published” or “Custom quote.” ZenMaid’s pricing page scales with team size, and the checked snapshot does not include the per-cleaner amounts, so every ZenMaid cell says “Not published.”

The feature table under the slider still lists monthly price, per-user fees, route optimization, multi-cleaner dispatch, and online booking for Clean Scheduler, Jobber, and Housecall Pro.
