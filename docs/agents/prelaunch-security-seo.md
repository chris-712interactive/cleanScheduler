# Pre-launch security headers and public SEO titles

No migration. Host routing stays in `proxy.ts`. Do not add `middleware.ts`.

## Response headers

`next.config.ts` `headers()` sets these on `/` and `/:path*`:

- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-Frame-Options: SAMEORIGIN`

`Strict-Transport-Security: max-age=63072000; includeSubDomains` is added only when `NEXT_PUBLIC_APP_ENV=prod` or `VERCEL_ENV=production`. Local `lvh.me` stays HTTP and does not receive HSTS.

There is no `Content-Security-Policy`. Stripe Elements and Checkout, Cloudflare Turnstile, Plaid Link, Sentry, MapLibre tiles, and Next.js inline scripts are not covered by a tested CSP builder in this repo.

`SAMEORIGIN` is safe here: public booking is a first-party `/book` page, not an embeddable widget. Campaign email previews use `srcDoc` iframes, which framing headers do not block. The existing `/support-push-sw.js` cache and `Service-Worker-Allowed` headers stay in place.

Header values live in `lib/security/responseHeaders.ts`.

## Document titles

The root layout sets `title.template` to `%s | Clean Scheduler`. Feature, audience, compare, why, and help-guide pages previously appended `| Clean Scheduler` themselves, so the rendered title ended with `| Clean Scheduler | Clean Scheduler`.

`platformTitleSegment()` in `lib/marketing/platformPageTitle.ts` strips a trailing brand suffix. `buildPageMetadata`, `buildMarketingPageMetadata`, and `buildHelpPageMetadata` use that segment. Those pages no longer append the brand. A title that mentions Clean Scheduler in the middle, such as `Why Clean Scheduler for cleaning businesses`, keeps that wording and still gets one suffix. Missing SEO or guide pages use `{ title: { absolute: 'Clean Scheduler' } }` so the template does not produce `Clean Scheduler | Clean Scheduler`.

`lib/marketing/platformPageTitle.test.ts` guards sitemap SEO and guide titles against a duplicated suffix.

## Help guide Open Graph images

`/help/cleaning-businesses/[slug]` and `/help/customers/[slug]` now use `buildHelpPageMetadata()`, which sets `openGraph.images` and Twitter `summary_large_image` to `DEFAULT_OG_IMAGE` (`/marketing/og-home.png`), matching the other marketing and help hub pages.
