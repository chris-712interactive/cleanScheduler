# Public conversion-flow UX

Public booking, password reset, referral join, trial signup, and unpublished tenant `/site` 404 titles. No migration. Auth, cookies, `proxy.ts`, and session handling stay unchanged.

## Booking request

`app/book/book.module.scss` keeps City / State / ZIP in one column below `40rem` (including a `390px` phone). From `40rem` the row uses `minmax(0, …)` tracks, and `.field` plus the inputs set `min-width: 0` and `width: 100%` so the ZIP control stays inside the form card. Instant booking uses the same row styles.

Preferred time options live in `lib/booking/preferredTimeOptions.ts`. The empty value is the single **Flexible** choice. A second `flexible` option is not rendered. The submit action still accepts a posted `flexible` value.

## Forgot password

`/forgot-password` shows `MarketingLogo` above the card, matching `/sign-in`. On the marketing host the logo links to `/` and the marketing footer stays. On a tenant, customer, or admin host the logo is not a home link and the marketing footer is omitted.

The form keeps one **Sign in** link on the card. **Back to sign in** is gone.

When `isOutboundSuppressed()` is true, the page still explains that reset email is off, and `forgotPasswordFormLocked` disables the email field and **Send reset link**.

## Referral join

`/join` without `?ref=` still says a referral link is required. The card now includes the brand mark (unless the host is white-label), a **Sign in** link to the customer portal, and a marketing homepage link when the platform brand is shown.

## Start trial

Step 1 marks **Business name** and **Your web address** as required. The web address is suggested from the business name. The details step rejects an invalid owner email before the password step. **Continue** stays disabled until both are filled and the slug is available, and a hint explains that. The workspace domain suffix sits inline beside the slug input on desktop and wraps under the field on small screens. Step 3 lists the 8-character and match password rules and adds **Show** / **Hide** on each password field.

## Tenant `/site` 404 title

`app/site/layout.tsx` still defaults to **Cleaning services** for a published site that has not set a page title. When `/site` or `/site/[slug]` calls `notFound()`, `generateMetadata` returns `tenantSiteNotFoundMetadata()` and `app/site/not-found.tsx` sets the absolute title **Page not found**. The nested not-found file is required because a thrown `notFound()` otherwise leaves the layout default in the document title. Published pages keep `buildTenantSitePageMetadata`.
