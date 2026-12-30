# Legal operator wording

Public Terms, Privacy, and Data Retention pages name the operator as `LEGAL_OPERATOR_NAME` (`Carline Dad Enterprises, LLC`) in `lib/legal/site.ts`. `NEW_BUSINESS_LAUNCH_SPONSOR_NAME` reuses that constant. Product copy still uses `PRODUCT_NAME` (`Clean Scheduler`), including Terms sections 1, 5, and 10.

Mail lines on those three pages use `formatLegalBusinessAddress()`. Do not add `d/b/a`, a formation state, or another address.

Terms, Privacy, and Data Retention show `Last updated: December 31, 2026`. Terms also say the new text applies immediately to accounts created on or after that date, and to existing accounts on January 15, 2027. Data Retention uses `DATA_RETENTION_LAST_UPDATED`. `LEGAL_LAST_UPDATED` stays `July 30, 2026` for SMS, help, and security pages.

Governing law is Florida, with disputes in the state or federal courts serving Lee County, Florida. Organization JSON-LD `legalName` is the operator; `name` stays Clean Scheduler.

Tests: `lib/legal/termsPage.test.ts`, `lib/marketing/seoJsonLd.test.ts`.
