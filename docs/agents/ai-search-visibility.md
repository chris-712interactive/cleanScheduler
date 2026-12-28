# AI and search visibility

Public marketing pages stay on the apex host. `app/robots.ts` and `app/sitemap.ts` still branch on `loadRequestTenantSiteSeo()`. Tenant hosts keep `lib/tenantSite/robotsPolicy.ts`. This change does not alter `proxy.ts`.

## Robots

`buildPlatformRobots()` in `lib/marketing/platformRobots.ts` is the apex file. `*` and the named crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended, OAI-SearchBot, Bingbot) each get the same Allow and Disallow group. A crawler that only reads its own User-agent group still sees the marketing allows.

Disallow prefixes: `/api/`, `/admin/`, `/tenant/`, `/customer/`, `/portal`, and auth flows (`/sign-in`, `/forgot-password`, `/reset-password`, `/complete-employee-invite`, `/access-denied`, `/onboarding`, `/auth/`, `/join`). Customer-help articles stay noindex and out of the sitemap. They are not in the disallow list.

## Sitemap and llms.txt

`buildPlatformSitemap()` in `lib/marketing/publicSitemap.ts` emits absolute URLs from `getPublicOrigin(null)`. On production that origin is `https://cleanscheduler.com`. Paths come from the static marketing list, `getAllPublicSeoPaths()` (features, audiences, comparisons, why, owner guides), and the public help pages. `/help/customers` is omitted. `/help/developers` is the public read-only AI connector guide and is listed in `buildLlmsTxt`.

`/programs/new-business-launch`, the apply form, and the terms are in `buildPlatformSitemap`. `/programs/` is on the robots allow list. `/programs/new-business-launch/apply/received` is `noindex` and is not in the sitemap. The program page JSON-LD is Organization plus FAQPage (`buildLaunchProgramJsonLd`).

`/llms.txt` is `app/llms.txt/route.ts`. The body is `buildLlmsTxt()` in `lib/marketing/llmsTxt.ts`: hero and feature copy, persona lines, and plan prices from `PLATFORM_TIER_ENTITLEMENTS`. `www` redirects to the apex file. Any other host returns 404 so a tenant site does not advertise the product. The route is outside the proxy matcher because the path contains a dot. Do not add a tenant rewrite for it.

Do not put customer counts, ratings, testimonials, or uncited competitor prices in that file. The no-add-ons disclaimer is the only competitor pricing sentence, and it points at the dated public-page note in `lib/marketing/noAddOnComparison.ts`.

## Document titles and Open Graph

The root layout template appends `| Clean Scheduler`. Public page metadata must pass the title segment only. `platformTitleSegment()` strips a trailing brand suffix if one is present. Help guide pages use `buildHelpPageMetadata()`, which includes the default OG image. Details: `docs/agents/prelaunch-security-seo.md`.

## JSON-LD

`lib/marketing/seoJsonLd.ts` builds Organization and SoftwareApplication offers with `buildSubscriptionOffers()`. Homepage and pricing pass the tiers already loaded for the price table (`getPlatformPricingDisplay()`). Other marketing JSON-LD uses `entitlementPlanOffers()` so the numbers are not retyped. `/help/faq` uses `buildMarketingFaqPageJsonLd()` (WebPage on that URL, FAQPage, and the same offers). Do not add `aggregateRating`.

## Owner FAQ

`lib/marketing/ownerFaq.ts` is the owner Q&A for recurring cleans, cancellations, failed card holds, crews, the portal, and pricing. Wording for series preview, cancellation notices, at-risk holds, and quality close rate follows `docs/agents/marketing-owner-pains.md`. Prices are read from entitlements. `components/marketing/OwnerFaq.tsx` renders those answers as HTML on `/help/faq`. The homepage FAQ is the short `MARKETING_HOME_FAQ` list and links to `/help/faq` for the remaining questions. Homepage JSON-LD uses that visible short list. Comparison pages stay the existing SEO content. They do not gain new claims about competitor features or prices.

## Accounts that are not in git

Submitting the sitemap, requesting indexing, and creating review-site profiles are account steps. They are not part of this repo:

- Google Search Console for the apex property
- Bing Webmaster Tools
- Capterra and G2, if a public listing is wanted later

Do not invent ratings to fill those profiles.
